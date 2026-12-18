import type { DomainRuleRecord } from './sc';

export type JurisdictionRegime = 'NCCI' | 'INDEPENDENT_BUREAU' | 'MONOPOLISTIC_STATE_FUND';

export interface JurisdictionProfile {
  code: string;
  name: string;
  regime: JurisdictionRegime;
  supported: boolean;
  bureauName: string;
  bureauAcronym: string;
  bureauUrl: string;
  usesNcciClassCodes: boolean;
  authoritySource: string;
  caveats: string[];
}

const NCCI_NAME = 'National Council on Compensation Insurance';
const NCCI_ACRONYM = 'NCCI';
const NCCI_URL = 'https://www.ncci.com/';
const NCCI_BASE_AUTHORITY = 'NCCI Basic Manual Rule 2-H (Subcontractors & Uninsured Subcontractor Remuneration)';

function ncciState(
  code: string,
  name: string,
  opts: { authoritySource?: string; caveats?: string[] } = {}
): JurisdictionProfile {
  return {
    code,
    name,
    regime: 'NCCI',
    supported: true,
    bureauName: NCCI_NAME,
    bureauAcronym: NCCI_ACRONYM,
    bureauUrl: NCCI_URL,
    usesNcciClassCodes: true,
    authoritySource: opts.authoritySource ?? `${NCCI_BASE_AUTHORITY} (${name})`,
    caveats: opts.caveats ?? [],
  };
}

function independentState(
  code: string,
  name: string,
  bureauAcronym: string,
  bureauName: string,
  bureauUrl: string,
  usesNcciClassCodes: boolean,
  opts: { authoritySource?: string; caveats?: string[] } = {}
): JurisdictionProfile {
  return {
    code,
    name,
    regime: 'INDEPENDENT_BUREAU',
    supported: true,
    bureauName,
    bureauAcronym,
    bureauUrl,
    usesNcciClassCodes,
    authoritySource:
      opts.authoritySource ??
      `${bureauName} (${bureauAcronym}) Basic Manual — Uninsured Subcontractor Audit Rules`,
    caveats: opts.caveats ?? [],
  };
}

function monopolisticState(
  code: string,
  name: string,
  bureauAcronym: string,
  bureauName: string,
  bureauUrl: string,
  caveats: string[]
): JurisdictionProfile {
  return {
    code,
    name,
    regime: 'MONOPOLISTIC_STATE_FUND',
    supported: false,
    bureauName,
    bureauAcronym,
    bureauUrl,
    usesNcciClassCodes: code === 'OH',
    authoritySource: `${bureauName} (${bureauAcronym}) Monopolistic State Fund`,
    caveats,
  };
}

/**
 * Complete catalog of all 51 US jurisdictions (50 states + DC):
 * - 36 NCCI jurisdictions (35 states + DC) — Supported
 * - 11 Independent Rating Bureau states — Supported with bureau-specific notices
 * - 4 Monopolistic State Fund states (ND, OH, WA, WY) — Explicit abstention (UNSUPPORTED_RULE_NEEDS_REVIEW)
 */
export const US_JURISDICTIONS: readonly JurisdictionProfile[] = [
  // --- 36 NCCI Jurisdictions (35 States + DC) ---
  ncciState('AL', 'Alabama'),
  ncciState('AK', 'Alaska', {
    authoritySource: 'Alaska Stat. § 23.30.045(a); NCCI Basic Manual Rule 2-H',
  }),
  ncciState('AZ', 'Arizona'),
  ncciState('AR', 'Arkansas'),
  ncciState('CO', 'Colorado', {
    caveats: [
      'Colorado requires clear independent-contractor status (9-point test / C.R.S. § 8-40-202) or active WC coverage to exclude subcontractors.',
    ],
  }),
  ncciState('CT', 'Connecticut'),
  ncciState('DC', 'District of Columbia'),
  ncciState('FL', 'Florida', {
    authoritySource: 'Fla. Stat. § 440.10 & § 440.05; NCCI Basic Manual Rule 2-H',
    caveats: [
      'Florida construction rules are strict: sole proprietors in construction generally cannot hold a WC exemption, and corporate officer exemptions (Fla. Stat. § 440.05) cover only the named officer, not helpers or crews.',
    ],
  }),
  ncciState('GA', 'Georgia'),
  ncciState('HI', 'Hawaii'),
  ncciState('ID', 'Idaho'),
  ncciState('IL', 'Illinois'),
  ncciState('IA', 'Iowa'),
  ncciState('KS', 'Kansas'),
  ncciState('KY', 'Kentucky'),
  ncciState('LA', 'Louisiana'),
  ncciState('ME', 'Maine'),
  ncciState('MD', 'Maryland'),
  ncciState('MS', 'Mississippi'),
  ncciState('MO', 'Missouri'),
  ncciState('MT', 'Montana', {
    caveats: [
      'Montana independent contractors require a valid Independent Contractor Exemption Certificate (ICEC) when operating without WC coverage.',
    ],
  }),
  ncciState('NE', 'Nebraska'),
  ncciState('NV', 'Nevada'),
  ncciState('NH', 'New Hampshire'),
  ncciState('NM', 'New Mexico'),
  ncciState('OK', 'Oklahoma', {
    caveats: [
      'Oklahoma Affidavit of Exempt Status (Form CC-Form-36A) may apply to qualifying independent contractors; never auto-apply exemptions without verified documentation.',
    ],
  }),
  ncciState('OR', 'Oregon'),
  ncciState('RI', 'Rhode Island'),
  ncciState('SC', 'South Carolina', {
    authoritySource:
      'South Carolina Code of Laws § 42-1-400 & § 42-1-410 (Statutory Employer Liability); NCCI Basic Manual Rule 2-H (Subcontractors)',
  }),
  ncciState('SD', 'South Dakota'),
  ncciState('TN', 'Tennessee', {
    caveats: [
      'Tennessee maintains a Construction Services Provider Exemption Registry; confirm registry validity dates before excluding exempt subs.',
    ],
  }),
  ncciState('TX', 'Texas', {
    authoritySource: 'Texas Labor Code Ch. 406 (Subch. F); NCCI Basic Manual Rule 2-H (TX Advisory)',
    caveats: [
      'Texas does not mandate private WC coverage for most employers, but when you carry a TX WC policy, uninsured subcontractors can be charged at audit unless covered by a valid COI or executed DWC Form-83 / DWC Form-85 written agreement.',
    ],
  }),
  ncciState('UT', 'Utah', {
    caveats: [
      'Utah Labor Commission Workers Compensation Coverage Waivers (WCCW) must be verified for active dates covering work performed.',
    ],
  }),
  ncciState('VT', 'Vermont'),
  ncciState('VA', 'Virginia'),
  ncciState('WV', 'West Virginia'),

  // --- 11 Independent Rating Bureau States ---
  independentState(
    'CA',
    'California',
    'WCIRB',
    "Workers' Compensation Insurance Rating Bureau of California",
    'https://www.wcirb.com/',
    false,
    {
      authoritySource: 'WCIRB California Uniform Statistical Reporting Plan (USRP); Cal. Lab. Code § 2750.5 & § 2775',
      caveats: [
        'California uses WCIRB class codes (not NCCI codes). Verify class codes directly against your CA policy declarations.',
        'Under Cal. Lab. Code § 2750.5 and AB 5, an unlicensed construction subcontractor or worker failing the ABC test is generally treated as a statutory employee regardless of 1099 status.',
      ],
    }
  ),
  independentState(
    'DE',
    'Delaware',
    'DCRB',
    'Delaware Compensation Rating Bureau',
    'https://www.dcrb.com/',
    false,
    {
      caveats: [
        'Delaware uses DCRB class codes (not NCCI codes). Enter class codes directly from your DE policy schedule.',
      ],
    }
  ),
  independentState(
    'IN',
    'Indiana',
    'ICRB',
    'Indiana Compensation Rating Bureau',
    'https://www.icrb.net/',
    true,
    {
      caveats: [
        'Indiana follows NCCI codes with ICRB state exceptions. Independent contractors without WC coverage generally require a valid Worker’s Compensation Clearance Certificate (WCE-1).',
      ],
    }
  ),
  independentState(
    'MA',
    'Massachusetts',
    'WCRIBMA',
    "Workers' Compensation Rating and Inspection Bureau of Massachusetts",
    'https://www.wcribma.org/',
    true,
    {
      caveats: [
        'Massachusetts enforces a strict 3-prong independent contractor statute (M.G.L. c. 149, § 148B); misclassified 1099 subs are frequently added to WC payroll at audit.',
      ],
    }
  ),
  independentState(
    'MI',
    'Michigan',
    'CAOM',
    'Compensation Advisory Organization of Michigan',
    'https://www.caom.com/',
    true,
    {
      caveats: [
        'Michigan rules are filed by CAOM; verify sole-proprietor/independent contractor exclusions against your carrier audit instructions.',
      ],
    }
  ),
  independentState(
    'MN',
    'Minnesota',
    'MWCIA',
    "Minnesota Workers' Compensation Insurers Association",
    'https://www.mwcia.org/',
    true,
    {
      caveats: [
        'Minnesota construction subcontractors must satisfy the multi-factor independent contractor test and contractor registration requirements.',
      ],
    }
  ),
  independentState(
    'NJ',
    'New Jersey',
    'NJCRIB',
    'New Jersey Compensation Rating and Inspection Bureau',
    'https://www.njcrib.com/',
    false,
    {
      caveats: [
        'New Jersey maintains its own NJCRIB manual and class codes. Verify rates and subcontractor treatment against your NJ policy schedule.',
      ],
    }
  ),
  independentState(
    'NY',
    'New York',
    'NYCIRB',
    'New York Compensation Insurance Rating Board',
    'https://www.nycirb.org/',
    false,
    {
      authoritySource: 'NYCIRB Manual Rules; NY Workers Compensation Law § 56 & Construction Industry Fair Play Act',
      caveats: [
        'CRITICAL NEW YORK RULE: An ACORD 25 certificate is NOT accepted as statutory proof of NY workers compensation coverage. Carriers and NY WCB require Form C-105.2, U-26.3 (NYSIF), SI-12, or a valid CE-200 exemption.',
        'New York uses NYCIRB class codes (not NCCI codes). Enter class codes directly from your NY policy declarations.',
      ],
    }
  ),
  independentState(
    'NC',
    'North Carolina',
    'NCRB',
    'North Carolina Rate Bureau',
    'https://www.ncrb.org/',
    true,
    {
      authoritySource: 'N.C.G.S. § 97-19 (Statutory Employer); NCRB Basic Manual Rule 2-H',
      caveats: [
        'Under N.C.G.S. § 97-19, principal contractors face statutory employer liability for uninsured subcontractors unless valid WC coverage certificates are collected at the time of subletting.',
      ],
    }
  ),
  independentState(
    'PA',
    'Pennsylvania',
    'PCRB',
    'Pennsylvania Compensation Rating Bureau',
    'https://www.pcrb.com/',
    false,
    {
      authoritySource: 'PCRB Basic Manual; PA Construction Workplace Misclassification Act (Act 72)',
      caveats: [
        'Pennsylvania uses PCRB class codes (not NCCI codes). Enter class codes directly from your PA policy schedule.',
        'Under PA Act 72, construction subcontractors require a written contract and proof of independence/insurance to avoid employee reclassification.',
      ],
    }
  ),
  independentState(
    'WI',
    'Wisconsin',
    'WCRB',
    'Wisconsin Compensation Rating Bureau',
    'https://www.wcrb.org/',
    true,
    {
      caveats: [
        'Wisconsin enforces a strict 9-part statutory independent contractor test (Wis. Stat. § 102.07(8)(b)); failure to meet all 9 criteria can trigger audit inclusion.',
      ],
    }
  ),

  // --- 4 Monopolistic State Fund States (Explicit Abstention) ---
  monopolisticState(
    'ND',
    'North Dakota',
    'WSI',
    'North Dakota Workforce Safety & Insurance',
    'https://www.workforcesafety.com/',
    [
      'North Dakota is a monopolistic state-fund jurisdiction (WSI). Private-market commercial WC audit reconstruction is not supported; reconcile directly through your WSI employer account.',
    ]
  ),
  monopolisticState(
    'OH',
    'Ohio',
    'BWC',
    'Ohio Bureau of Workers’ Compensation',
    'https://info.bwc.ohio.gov/',
    [
      'Ohio is a monopolistic state-fund jurisdiction (Ohio BWC). Private-market commercial WC audit reconstruction is not supported; verify subcontractor BWC Certificates of Premium Payment directly with Ohio BWC.',
    ]
  ),
  monopolisticState(
    'WA',
    'Washington',
    'L&I',
    'Washington State Department of Labor & Industries',
    'https://lni.wa.gov/',
    [
      'Washington is a monopolistic state-fund jurisdiction (WA L&I) rated on worker hours rather than $100 of payroll. Private-market per-$100 payroll reconstruction does not apply.',
    ]
  ),
  monopolisticState(
    'WY',
    'Wyoming',
    'DWS',
    'Wyoming Department of Workforce Services',
    'https://dws.wyo.gov/',
    [
      'Wyoming is a monopolistic state-fund jurisdiction (WY DWS) using NAICS classification codes. Private-market commercial WC audit reconstruction is not supported.',
    ]
  ),
];

const JURISDICTION_BY_CODE = new Map<string, JurisdictionProfile>(
  US_JURISDICTIONS.map((profile) => [profile.code, profile])
);

export function getJurisdictionProfile(code: string | null | undefined): JurisdictionProfile | null {
  if (!code) return null;
  return JURISDICTION_BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

/**
 * Generates deterministic, versioned rule records for any supported private-market US jurisdiction
 * (36 NCCI + 11 Independent Rating Bureau = 47 jurisdictions).
 * Preserves legacy South Carolina rule IDs (`sc-...-v1`) for full backward compatibility.
 */
export function buildRulesForJurisdiction(profile: JurisdictionProfile): DomainRuleRecord[] {
  if (!profile.supported) return [];

  const lower = profile.code.toLowerCase();
  const prefix =
    profile.code === 'SC'
      ? 'sc'
      : profile.regime === 'NCCI'
        ? `ncci-${lower}`
        : `${profile.bureauAcronym.toLowerCase()}-${lower}`;

  const caveatText = profile.caveats.length ? ` ${profile.caveats.join(' ')}` : '';
  const standardLimitation =
    `A Certificate of Insurance (COI) is documentary support only and does not legally guarantee in-force coverage or carrier acceptance.${caveatText} Consult your broker or carrier auditor for binding determinations.`;

  return [
    {
      id: `${prefix}-uninsured-sub-full-payment-v1`,
      jurisdiction: profile.code,
      effective_from: '2020-01-01',
      effective_to: null,
      status: 'APPROVED',
      authority_source: profile.authoritySource,
      authority_url: profile.bureauUrl,
      retrieved_at: '2026-12-17',
      reviewer: `Baseline conservative ${profile.bureauAcronym} rule — pending external licensed broker/CPCU sign-off`,
      calculation_mode: 'FULL_VENDOR_PAYMENTS',
      description: `In ${profile.name} (${profile.bureauAcronym}), when satisfactory documentary evidence of workers compensation coverage is absent for a subcontractor performing work in the policy period, conservative audit exposure defaults to 100% of vendor payments under your policy's applicable trade classification rate.`,
      limitations_notice: standardLimitation,
    },
    {
      id: `${prefix}-policy-boundary-allocation-v1`,
      jurisdiction: profile.code,
      effective_from: '2020-01-01',
      effective_to: null,
      status: 'APPROVED',
      authority_source: `${profile.bureauAcronym} Policy Period & Remuneration Allocation Principles`,
      authority_url: profile.bureauUrl,
      retrieved_at: '2026-12-17',
      reviewer: `Baseline conservative ${profile.bureauAcronym} rule — pending external licensed broker/CPCU sign-off`,
      calculation_mode: 'POLICY_BOUNDARY_REVIEW',
      description:
        'Payments whose work performance dates span the policy inception or expiration boundary must not be auto-prorated silently; they require invoice or job-cost allocation review.',
      limitations_notice:
        'Verify exact dates worked from subcontractor invoices, lien waivers, or job logs before contesting boundary charges.',
    },
    {
      id: `${prefix}-conditional-labor-material-split-v1`,
      jurisdiction: profile.code,
      effective_from: '2020-01-01',
      effective_to: null,
      status: 'DRAFT',
      authority_source: `${profile.bureauAcronym} Subcontractor Labor vs. Materials Allocation Guidance (Conditional)`,
      authority_url: profile.bureauUrl,
      retrieved_at: '2026-12-17',
      reviewer: null,
      calculation_mode: 'CONDITIONAL_LABOR_MATERIAL_SCENARIO',
      description:
        'Conditional scenario modeling only: where complete itemized invoices clearly separate materials/equipment from labor, an auditor may consider reduced labor-portion exposure subject to carrier and bureau rule verification.',
      limitations_notice:
        'DRAFT RULE — Hypothetical scenario only. Carriers frequently default to full contract price or state minimum labor percentages without itemized invoices.',
    },
  ];
}
