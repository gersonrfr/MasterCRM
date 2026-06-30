import { api } from '@/lib/api';

export interface CompanyProfile {
  legalName: string;
  tradeName: string;
  taxId: string;
  businessSegment: string;
  website: string;
  email: string;
  phone: string;
  addressLine: string;
  city: string;
  state: string;
  country: string;
  description: string;
  brandVoice: string;
  officialLinks: string[];
  internalNotes: string;
}

export interface OrganizationGeneralSettings {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  settings: {
    companyProfile?: Partial<CompanyProfile> | null;
    [key: string]: unknown;
  };
}

export interface UpdateOrganizationGeneralInput {
  name?: string;
  logoUrl?: string | null;
  companyProfile?: Partial<CompanyProfile> | null;
}

export const EMPTY_COMPANY_PROFILE: CompanyProfile = {
  legalName: '',
  tradeName: '',
  taxId: '',
  businessSegment: '',
  website: '',
  email: '',
  phone: '',
  addressLine: '',
  city: '',
  state: '',
  country: 'Brasil',
  description: '',
  brandVoice: '',
  officialLinks: [],
  internalNotes: '',
};

export function normalizeCompanyProfile(
  settings?: OrganizationGeneralSettings['settings'] | null,
): CompanyProfile {
  const profile = settings?.companyProfile;
  if (!profile || typeof profile !== 'object') return EMPTY_COMPANY_PROFILE;

  return {
    ...EMPTY_COMPANY_PROFILE,
    ...profile,
    officialLinks: Array.isArray(profile.officialLinks)
      ? profile.officialLinks
      : [],
  };
}

export const organizationGeneralService = {
  async get(): Promise<OrganizationGeneralSettings> {
    const { data } = await api.get('/organizations/current');
    return data.data ?? data;
  },

  async update(
    input: UpdateOrganizationGeneralInput,
  ): Promise<OrganizationGeneralSettings> {
    const { data } = await api.patch('/organizations/current', input);
    return data.data ?? data;
  },
};
