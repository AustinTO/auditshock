export interface JurisdictionOption {
  code: string;
  name: string;
  regime: 'NCCI' | 'INDEPENDENT_BUREAU' | 'MONOPOLISTIC_STATE_FUND';
  supported: boolean;
  bureauAcronym: string;
  bureauName: string;
  usesNcciClassCodes: boolean;
  caveats: string[];
}

export const FALLBACK_US_JURISDICTIONS: JurisdictionOption[] = [
  // 36 NCCI Jurisdictions (35 states + DC)
  { code: 'AL', name: 'Alabama', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'AK', name: 'Alaska', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'AZ', name: 'Arizona', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'AR', name: 'Arkansas', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'CO', name: 'Colorado', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'CT', name: 'Connecticut', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'DC', name: 'District of Columbia', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'FL', name: 'Florida', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'GA', name: 'Georgia', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'HI', name: 'Hawaii', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'ID', name: 'Idaho', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'IL', name: 'Illinois', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'IA', name: 'Iowa', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'KS', name: 'Kansas', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'KY', name: 'Kentucky', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'LA', name: 'Louisiana', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'ME', name: 'Maine', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'MD', name: 'Maryland', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'MS', name: 'Mississippi', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'MO', name: 'Missouri', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'MT', name: 'Montana', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'NE', name: 'Nebraska', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'NV', name: 'Nevada', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'NH', name: 'New Hampshire', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'NM', name: 'New Mexico', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'OK', name: 'Oklahoma', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'OR', name: 'Oregon', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'RI', name: 'Rhode Island', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'SC', name: 'South Carolina', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'SD', name: 'South Dakota', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'TN', name: 'Tennessee', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'TX', name: 'Texas', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'UT', name: 'Utah', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'VT', name: 'Vermont', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'VA', name: 'Virginia', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },
  { code: 'WV', name: 'West Virginia', regime: 'NCCI', supported: true, bureauAcronym: 'NCCI', bureauName: 'National Council on Compensation Insurance', usesNcciClassCodes: true, caveats: [] },

  // 11 Independent Rating Bureau States
  { code: 'CA', name: 'California', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'WCIRB', bureauName: "Workers' Compensation Insurance Rating Bureau of California", usesNcciClassCodes: false, caveats: [] },
  { code: 'DE', name: 'Delaware', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'DCRB', bureauName: 'Delaware Compensation Rating Bureau', usesNcciClassCodes: false, caveats: [] },
  { code: 'IN', name: 'Indiana', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'ICRB', bureauName: 'Indiana Compensation Rating Bureau', usesNcciClassCodes: true, caveats: [] },
  { code: 'MA', name: 'Massachusetts', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'WCRIBMA', bureauName: "Workers' Compensation Rating and Inspection Bureau of Massachusetts", usesNcciClassCodes: true, caveats: [] },
  { code: 'MI', name: 'Michigan', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'CAOM', bureauName: 'Compensation Advisory Organization of Michigan', usesNcciClassCodes: true, caveats: [] },
  { code: 'MN', name: 'Minnesota', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'MWCIA', bureauName: "Minnesota Workers' Compensation Insurers Association", usesNcciClassCodes: true, caveats: [] },
  { code: 'NJ', name: 'New Jersey', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'NJCRIB', bureauName: 'New Jersey Compensation Rating and Inspection Bureau', usesNcciClassCodes: false, caveats: [] },
  { code: 'NY', name: 'New York', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'NYCIRB', bureauName: 'New York Compensation Insurance Rating Board', usesNcciClassCodes: false, caveats: [] },
  { code: 'NC', name: 'North Carolina', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'NCRB', bureauName: 'North Carolina Rate Bureau', usesNcciClassCodes: true, caveats: [] },
  { code: 'PA', name: 'Pennsylvania', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'PCRB', bureauName: 'Pennsylvania Compensation Rating Bureau', usesNcciClassCodes: false, caveats: [] },
  { code: 'WI', name: 'Wisconsin', regime: 'INDEPENDENT_BUREAU', supported: true, bureauAcronym: 'WCRB', bureauName: 'Wisconsin Compensation Rating Bureau', usesNcciClassCodes: true, caveats: [] },

  // 4 Monopolistic State Fund States (Explicit Abstention)
  { code: 'ND', name: 'North Dakota', regime: 'MONOPOLISTIC_STATE_FUND', supported: false, bureauAcronym: 'WSI', bureauName: 'North Dakota Workforce Safety & Insurance', usesNcciClassCodes: false, caveats: [] },
  { code: 'OH', name: 'Ohio', regime: 'MONOPOLISTIC_STATE_FUND', supported: false, bureauAcronym: 'BWC', bureauName: 'Ohio Bureau of Workers’ Compensation', usesNcciClassCodes: true, caveats: [] },
  { code: 'WA', name: 'Washington', regime: 'MONOPOLISTIC_STATE_FUND', supported: false, bureauAcronym: 'L&I', bureauName: 'Washington State Department of Labor & Industries', usesNcciClassCodes: false, caveats: [] },
  { code: 'WY', name: 'Wyoming', regime: 'MONOPOLISTIC_STATE_FUND', supported: false, bureauAcronym: 'DWS', bureauName: 'Wyoming Department of Workforce Services', usesNcciClassCodes: false, caveats: [] },
];
