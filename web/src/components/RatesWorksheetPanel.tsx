import React, { useEffect, useState } from 'react';
import { apiClient } from '../lib/api';

interface Props {
  auditId: string;
  vendors: any[];
  initialRates: any[];
  initialModifiers: any[];
  initialCarrierLines: any[];
  onSaved: () => Promise<void>;
}

export function RatesWorksheetPanel({
  auditId,
  vendors,
  initialRates,
  initialModifiers,
  initialCarrierLines,
  onSaved,
}: Props) {
  const [rates, setRates] = useState<Array<{ class_code: string; description: string; rate_dollars: string }>>([]);
  const [modifiers, setModifiers] = useState<
    Array<{ modifier_type: string; label: string; factor: string; flat_dollars: string; apply_order: number }>
  >([]);
  const [lines, setLines] = useState<
    Array<{
      id?: string;
      vendor_id: string;
      raw_label: string;
      class_code: string;
      work_start_date: string;
      work_end_date: string;
      billed_exposure_dollars: string;
      billed_rate_dollars: string;
      billed_premium_dollars: string;
    }>
  >([]);
  const [savingRates, setSavingRates] = useState(false);
  const [savingLines, setSavingLines] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRates(
      initialRates.map((r) => ({
        class_code: r.class_code ?? '',
        description: r.description ?? '',
        rate_dollars: ((r.rate_micros_per_100 ?? 0) / 1_000_000).toFixed(2),
      }))
    );
    setModifiers(
      initialModifiers.map((m, idx) => ({
        modifier_type: m.modifierType ?? m.modifier_type ?? 'EMR',
        label: m.label ?? '',
        factor: m.factorMicros != null ? (m.factorMicros / 1_000_000).toFixed(4) : '',
        flat_dollars: m.flatCents != null ? (m.flatCents / 100).toFixed(2) : '',
        apply_order: Number(m.applyOrder ?? m.apply_order ?? idx + 1),
      }))
    );
    setLines(
      initialCarrierLines.map((l) => ({
        id: l.id,
        vendor_id: l.vendor_id ?? '',
        raw_label: l.raw_label ?? '',
        class_code: l.class_code ?? '',
        work_start_date: l.work_start_date ?? '',
        work_end_date: l.work_end_date ?? '',
        billed_exposure_dollars: ((l.billed_exposure_cents ?? 0) / 100).toFixed(2),
        billed_rate_dollars:
          l.billed_rate_micros_per_100 != null ? (l.billed_rate_micros_per_100 / 1_000_000).toFixed(2) : '',
        billed_premium_dollars:
          l.billed_premium_cents != null ? (l.billed_premium_cents / 100).toFixed(2) : '',
      }))
    );
  }, [initialRates, initialModifiers, initialCarrierLines]);

  async function handleSaveRates() {
    setSavingRates(true);
    setError(null);
    setStatus(null);
    try {
      const class_rates = rates
        .filter((r) => r.class_code.trim())
        .map((r) => ({
          class_code: r.class_code.trim().toUpperCase(),
          description: r.description.trim() || null,
          rate_micros_per_100: Math.round((Number.parseFloat(r.rate_dollars) || 0) * 1_000_000),
          confirmed_by_user: true,
        }));
      const mappedModifiers = modifiers.map((m, idx) => ({
        modifier_type: m.modifier_type,
        label: m.label.trim() || null,
        factor_micros: m.factor.trim() ? Math.round(Number.parseFloat(m.factor) * 1_000_000) : null,
        flat_cents: m.flat_dollars.trim() ? Math.round(Number.parseFloat(m.flat_dollars) * 100) : null,
        apply_order: Number(m.apply_order || idx + 1),
        confirmed_by_user: true,
      }));
      await apiClient.saveRates(auditId, { class_rates, modifiers: mappedModifiers });
      setStatus('Policy class rates and modifier waterfall saved.');
      await onSaved();
    } catch (err: any) {
      setError(err?.message || 'Unable to save rates.');
    } finally {
      setSavingRates(false);
    }
  }

  async function handleSaveLines() {
    setSavingLines(true);
    setError(null);
    setStatus(null);
    try {
      const payload = lines
        .filter((l) => l.raw_label.trim())
        .map((l) => ({
          ...(l.id ? { id: l.id } : {}),
          vendor_id: l.vendor_id || null,
          raw_label: l.raw_label.trim(),
          class_code: l.class_code.trim().toUpperCase() || null,
          work_start_date: l.work_start_date.trim() || null,
          work_end_date: l.work_end_date.trim() || null,
          billed_exposure_cents: Math.round((Number.parseFloat(l.billed_exposure_dollars) || 0) * 100),
          billed_rate_micros_per_100: l.billed_rate_dollars.trim()
            ? Math.round(Number.parseFloat(l.billed_rate_dollars) * 1_000_000)
            : null,
          billed_premium_cents: l.billed_premium_dollars.trim()
            ? Math.round(Number.parseFloat(l.billed_premium_dollars) * 100)
            : null,
          review_status: 'CONFIRMED',
        }));
      await apiClient.saveWorksheetLines(auditId, payload);
      setStatus('Carrier audit worksheet lines saved and reconstructed.');
      await onSaved();
    } catch (err: any) {
      setError(err?.message || 'Unable to save worksheet lines.');
    } finally {
      setSavingLines(false);
    }
  }

  return (
    <div className="grid" style={{ gap: 20 }}>
      {error && <div className="banner banner-error">{error}</div>}
      {status && (
        <div className="banner" style={{ background: 'rgba(52,211,153,0.14)', border: '1px solid rgba(52,211,153,0.4)' }}>
          {status}
        </div>
      )}

      <div className="card grid" style={{ gap: 14 }}>
        <div className="space-between">
          <div>
            <h3 style={{ margin: 0 }}>Policy Class Rates &amp; Modifier Waterfall</h3>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Enter rates from your WC declarations page (dollars per $100) and ordered modifiers (EMR, credits, fees).
            </p>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setRates([...rates, { class_code: '', description: '', rate_dollars: '5.00' }])}
            >
              + Add Class Rate
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setModifiers([
                  ...modifiers,
                  {
                    modifier_type: 'EMR',
                    label: 'Experience Mod',
                    factor: '1.0000',
                    flat_dollars: '',
                    apply_order: modifiers.length + 1,
                  },
                ])
              }
            >
              + Add Modifier
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={savingRates} onClick={() => void handleSaveRates()}>
              {savingRates ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>
        </div>

        {rates.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>NCCI Class Code</th>
                  <th>Trade Description</th>
                  <th>Rate ($ per $100)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rates.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <input
                        className="input mono"
                        placeholder="5551"
                        value={r.class_code}
                        onChange={(e) => {
                          const next = [...rates];
                          next[i] = { ...r, class_code: e.target.value };
                          setRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        placeholder="Roofing"
                        value={r.description}
                        onChange={(e) => {
                          const next = [...rates];
                          next[i] = { ...r, description: e.target.value };
                          setRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        type="number"
                        step="0.01"
                        value={r.rate_dollars}
                        onChange={(e) => {
                          const next = [...rates];
                          next[i] = { ...r, rate_dollars: e.target.value };
                          setRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setRates(rates.filter((_, idx) => idx !== i))}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {modifiers.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Type</th>
                  <th>Label</th>
                  <th>Factor (e.g. 1.12 or 0.90)</th>
                  <th>Flat Fee ($)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {modifiers.map((m, i) => (
                  <tr key={i}>
                    <td style={{ width: 80 }}>
                      <input
                        className="input mono"
                        type="number"
                        value={m.apply_order}
                        onChange={(e) => {
                          const next = [...modifiers];
                          next[i] = { ...m, apply_order: Number(e.target.value) };
                          setModifiers(next);
                        }}
                      />
                    </td>
                    <td>
                      <select
                        className="select"
                        value={m.modifier_type}
                        onChange={(e) => {
                          const next = [...modifiers];
                          next[i] = { ...m, modifier_type: e.target.value };
                          setModifiers(next);
                        }}
                      >
                        <option value="EMR">EMR</option>
                        <option value="SCHEDULE_CREDIT">Schedule Credit/Debit</option>
                        <option value="PREMIUM_DISCOUNT">Premium Discount</option>
                        <option value="EXPENSE_CONSTANT">Expense Constant</option>
                        <option value="TERRORISM">Terrorism</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </td>
                    <td>
                      <input
                        className="input"
                        value={m.label}
                        onChange={(e) => {
                          const next = [...modifiers];
                          next[i] = { ...m, label: e.target.value };
                          setModifiers(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        placeholder="1.1200"
                        value={m.factor}
                        onChange={(e) => {
                          const next = [...modifiers];
                          next[i] = { ...m, factor: e.target.value };
                          setModifiers(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="input mono"
                        placeholder="200.00"
                        value={m.flat_dollars}
                        onChange={(e) => {
                          const next = [...modifiers];
                          next[i] = { ...m, flat_dollars: e.target.value };
                          setModifiers(next);
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setModifiers(modifiers.filter((_, idx) => idx !== i))}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card grid" style={{ gap: 14 }}>
        <div className="space-between">
          <div>
            <h3 style={{ margin: 0 }}>Carrier Audit Worksheet Charge Lines</h3>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Review lines extracted by DeepSeek V4.1 Flash or add carrier billed lines manually to detect math,
              rate, duplicate, and out-of-period discrepancies.
            </p>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setLines([
                  ...lines,
                  {
                    vendor_id: '',
                    raw_label: '',
                    class_code: '',
                    work_start_date: '',
                    work_end_date: '',
                    billed_exposure_dollars: '0.00',
                    billed_rate_dollars: '',
                    billed_premium_dollars: '',
                  },
                ])
              }
            >
              + Add Carrier Line
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={savingLines} onClick={() => void handleSaveLines()}>
              {savingLines ? 'Saving...' : 'Save Worksheet Lines'}
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Carrier Label</th>
                <th>Linked Vendor</th>
                <th>Class</th>
                <th>Billed Exposure ($)</th>
                <th>Billed Rate ($/$100)</th>
                <th>Billed Premium ($)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => (
                <tr key={line.id ?? idx}>
                  <td>
                    <input
                      className="input"
                      placeholder="Smith Roofing LLC"
                      value={line.raw_label}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, raw_label: e.target.value };
                        setLines(next);
                      }}
                    />
                  </td>
                  <td>
                    <select
                      className="select"
                      value={line.vendor_id}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, vendor_id: e.target.value };
                        setLines(next);
                      }}
                    >
                      <option value="">(Unlinked)</option>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.canonical_name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ width: 100 }}>
                    <input
                      className="input mono"
                      placeholder="5551"
                      value={line.class_code}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, class_code: e.target.value };
                        setLines(next);
                      }}
                    />
                  </td>
                  <td style={{ width: 140 }}>
                    <input
                      className="input mono"
                      type="number"
                      step="0.01"
                      value={line.billed_exposure_dollars}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, billed_exposure_dollars: e.target.value };
                        setLines(next);
                      }}
                    />
                  </td>
                  <td style={{ width: 120 }}>
                    <input
                      className="input mono"
                      type="number"
                      step="0.01"
                      value={line.billed_rate_dollars}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, billed_rate_dollars: e.target.value };
                        setLines(next);
                      }}
                    />
                  </td>
                  <td style={{ width: 140 }}>
                    <input
                      className="input mono"
                      type="number"
                      step="0.01"
                      value={line.billed_premium_dollars}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, billed_premium_dollars: e.target.value };
                        setLines(next);
                      }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {!lines.length && (
                <tr>
                  <td colSpan={7} className="muted">
                    No carrier charge lines yet. Upload a carrier audit worksheet PDF or click &ldquo;+ Add Carrier
                    Line&rdquo;.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
