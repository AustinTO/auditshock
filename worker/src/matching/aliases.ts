import type { D1PreparedStatement } from '@cloudflare/workers-types';
import type { Bindings } from '../types/env';
import { askClef } from '../ai/clef';
import { normalizeName } from './normalize-name';

export function computeCandidateSimilarity(normA: string, normB: string): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  if (normA.includes(normB) || normB.includes(normA)) return 0.82;

  const wordsA = new Set(normA.split(' ').filter(Boolean));
  const wordsB = new Set(normB.split(' ').filter(Boolean));
  if (!wordsA.size || !wordsB.size) return 0;
  let intersection = 0;
  for (const word of wordsA) {
    if (wordsB.has(word)) intersection++;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

async function sha256Hex(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface VendorLike {
  id: string;
  canonical_name: string;
  normalized_name: string;
}

export interface AliasLike {
  id: string;
  vendor_id: string;
  raw_name: string;
  normalized_name: string;
}

export interface CoverageLike {
  id: string;
  source_document_id: string;
  named_insured: string | null;
  normalized_named_insured: string | null;
}

/**
 * Candidate-only vendor-to-COI matcher.
 * Uses deterministic alias/token similarity and escalates ambiguous mid-band pairs
 * to @cf/cloudflare/clef-flash (and @cf/cloudflare/clef-2 for borderline cases).
 * NEVER auto-confirms: every generated match is stored with status = 'NEEDS_REVIEW'.
 */
export async function suggestCandidateVendorMatches(
  env: Bindings,
  auditId: string,
  vendors: VendorLike[],
  aliases: AliasLike[],
  coverages: CoverageLike[]
): Promise<void> {
  const aliasByVendor = new Map<string, string[]>();
  for (const vendor of vendors) {
    aliasByVendor.set(vendor.id, [vendor.normalized_name].filter(Boolean));
  }
  for (const alias of aliases) {
    const list = aliasByVendor.get(alias.vendor_id);
    if (list && alias.normalized_name && !list.includes(alias.normalized_name)) {
      list.push(alias.normalized_name);
    }
  }

  for (const vendor of vendors) {
    const vendorNames = aliasByVendor.get(vendor.id) ?? [];
    for (const cov of coverages) {
      const covNorm = cov.normalized_named_insured || normalizeName(cov.named_insured);
      if (!covNorm || !vendorNames.length) continue;

      let bestScore = 0;
      for (const normName of vendorNames) {
        const score = computeCandidateSimilarity(normName, covNorm);
        if (score > bestScore) bestScore = score;
      }

      if (bestScore < 0.35) continue;

      const existing = await env.AUDITSHOCK_DB.prepare(
        'SELECT id FROM vendor_matches WHERE audit_id = ? AND vendor_id = ? AND coverage_record_id = ?'
      )
        .bind(auditId, vendor.id, cov.id)
        .all();
      if (existing.results.length) continue;

      let clefProb: number | null = null;
      let rule = bestScore === 1.0 ? 'NORMALIZED_NAME_EQUAL' : 'DETERMINISTIC_TOKEN_CANDIDATE';
      let clefReason: unknown = null;

      if (bestScore < 1.0 && env.AI?.run) {
        try {
          const state = {
            payment_vendor: { canonical_name: vendor.canonical_name, normalized_aliases: vendorNames },
            certificate_entity: { named_insured: cov.named_insured },
            deterministic_similarity: bestScore,
          };
          const flash = await askClef(env, auditId, cov.source_document_id, 'VENDOR_MATCH', state);
          clefProb = typeof flash?.same_business?.p_yes === 'number' ? flash.same_business.p_yes : null;
          clefReason = flash?.primary_reason ?? null;
          rule = 'CLEF_FLASH_CANDIDATE';

          if (clefProb !== null && clefProb >= 0.45 && clefProb <= 0.85) {
            const deep = await askClef(env, auditId, cov.source_document_id, 'VENDOR_MATCH_DEEP', state);
            if (typeof deep?.same_business?.p_yes === 'number') {
              clefProb = deep.same_business.p_yes;
              clefReason = deep?.primary_reason ?? clefReason;
              rule = 'CLEF_2_CANDIDATE';
            }
          }
        } catch {
          // Degrade cleanly to deterministic candidate score if AI is unavailable or budget-capped.
        }
      }

      if (bestScore < 0.5 && (clefProb === null || clefProb < 0.4)) continue;

      await env.AUDITSHOCK_DB.prepare(
        `INSERT OR IGNORE INTO vendor_matches
         (id, audit_id, vendor_id, coverage_record_id, deterministic_score, clef_probability, status, reason_json)
         VALUES (?, ?, ?, ?, ?, ?, 'NEEDS_REVIEW', ?)`
      )
        .bind(
          await sha256Hex(`${auditId}:match:${vendor.id}:${cov.id}`),
          auditId,
          vendor.id,
          cov.id,
          bestScore,
          clefProb,
          JSON.stringify({
            rule,
            similarity: bestScore,
            clefProbability: clefProb,
            primaryReason: clefReason,
            requiresHumanConfirmation: true,
          })
        )
        .run();
    }
  }
}

export function buildMergeVendorStatements(
  env: Bindings,
  auditId: string,
  targetVendorId: string,
  sourceVendorIds: string[]
): D1PreparedStatement[] {
  const uniqueSources = [...new Set(sourceVendorIds.filter((id) => id !== targetVendorId))];
  const statements: D1PreparedStatement[] = [];
  for (const sourceId of uniqueSources) {
    statements.push(
      env.AUDITSHOCK_DB.prepare(
        'UPDATE payments SET vendor_id = ? WHERE audit_id = ? AND vendor_id = ?'
      ).bind(targetVendorId, auditId, sourceId),
      env.AUDITSHOCK_DB.prepare(
        "UPDATE vendor_aliases SET vendor_id = ?, source = 'USER_MERGED' WHERE audit_id = ? AND vendor_id = ?"
      ).bind(targetVendorId, auditId, sourceId),
      // Remove duplicate coverage matches that already exist on target before repointing.
      env.AUDITSHOCK_DB.prepare(
        `DELETE FROM vendor_matches
         WHERE audit_id = ? AND vendor_id = ?
           AND coverage_record_id IN (
             SELECT coverage_record_id FROM vendor_matches WHERE audit_id = ? AND vendor_id = ?
           )`
      ).bind(auditId, sourceId, auditId, targetVendorId),
      env.AUDITSHOCK_DB.prepare(
        'UPDATE vendor_matches SET vendor_id = ? WHERE audit_id = ? AND vendor_id = ?'
      ).bind(targetVendorId, auditId, sourceId),
      env.AUDITSHOCK_DB.prepare(
        'DELETE FROM findings WHERE audit_id = ? AND vendor_id = ?'
      ).bind(auditId, sourceId),
      env.AUDITSHOCK_DB.prepare(
        'DELETE FROM vendors WHERE audit_id = ? AND id = ?'
      ).bind(auditId, sourceId)
    );
  }
  return statements;
}

export function buildSplitVendorAliasStatements(
  env: Bindings,
  auditId: string,
  alias: { id: string; raw_name: string; normalized_name: string },
  newVendorId: string,
  newCanonicalName: string,
  matchingPaymentIds: string[]
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [
    env.AUDITSHOCK_DB.prepare(
      'INSERT INTO vendors (id, audit_id, canonical_name, normalized_name) VALUES (?, ?, ?, ?)'
    ).bind(newVendorId, auditId, newCanonicalName, alias.normalized_name),
    env.AUDITSHOCK_DB.prepare(
      "UPDATE vendor_aliases SET vendor_id = ?, source = 'USER_SPLIT' WHERE id = ? AND audit_id = ?"
    ).bind(newVendorId, alias.id, auditId),
  ];

  for (let offset = 0; offset < matchingPaymentIds.length; offset += 50) {
    const chunk = matchingPaymentIds.slice(offset, offset + 50);
    statements.push(
      env.AUDITSHOCK_DB.prepare(
        `UPDATE payments SET vendor_id = ? WHERE audit_id = ? AND id IN (${chunk.map(() => '?').join(',')})`
      ).bind(newVendorId, auditId, ...chunk)
    );
  }
  return statements;
}
