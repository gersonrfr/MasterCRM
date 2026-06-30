'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Globe2, Mail, MapPin, Phone, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useOrgId } from '@/hooks/use-org-query-key';
import { useAuthStore } from '@/stores/auth-store';
import {
  EMPTY_COMPANY_PROFILE,
  normalizeCompanyProfile,
  organizationGeneralService,
  type CompanyProfile,
} from '@/features/settings/services/organization-general.service';

type TextProfileField = Exclude<keyof CompanyProfile, 'officialLinks'>;

const TEXT_PROFILE_FIELDS: TextProfileField[] = [
  'legalName',
  'tradeName',
  'taxId',
  'businessSegment',
  'website',
  'email',
  'phone',
  'addressLine',
  'city',
  'state',
  'country',
  'description',
  'brandVoice',
  'internalNotes',
];

function parseLinks(value: string) {
  return value
    .split(/[\n,]+/)
    .map((link) => link.trim())
    .filter(Boolean);
}

function trimProfile(profile: CompanyProfile, linksText: string): CompanyProfile {
  const next = { ...profile, officialLinks: parseLinks(linksText) };
  for (const field of TEXT_PROFILE_FIELDS) {
    const value = next[field];
    next[field] = typeof value === 'string' ? value.trim() : '';
  }
  return next;
}

export default function SettingsGeneralPage() {
  const queryClient = useQueryClient();
  const orgId = useOrgId();
  const activeOrgId = useAuthStore((s) => s.activeOrgId);

  const { data, isLoading } = useQuery({
    queryKey: ['organization-general', orgId],
    queryFn: () => organizationGeneralService.get(),
  });

  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [profile, setProfile] = useState<CompanyProfile>({
    ...EMPTY_COMPANY_PROFILE,
  });
  const [linksText, setLinksText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    const nextProfile = normalizeCompanyProfile(data.settings);
    setName(data.name ?? '');
    setLogoUrl(data.logoUrl ?? '');
    setProfile({ ...nextProfile });
    setLinksText(nextProfile.officialLinks.join('\n'));
  }, [data]);

  const updateProfile = (field: TextProfileField, value: string) => {
    setProfile((prev) => ({ ...prev, [field]: value }));
  };

  const updateOrgNameInStore = (nextName: string) => {
    useAuthStore.setState((state) => ({
      organizations: state.organizations.map((org) =>
        org.id === activeOrgId ? { ...org, name: nextName } : org,
      ),
    }));
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Informe o nome da organização');
      return;
    }

    setSaving(true);
    try {
      await organizationGeneralService.update({
        name: trimmedName,
        logoUrl: logoUrl.trim() || null,
        companyProfile: trimProfile(profile, linksText),
      });
      updateOrgNameInStore(trimmedName);
      toast.success('Dados da empresa salvos');
      queryClient.invalidateQueries({ queryKey: ['organization-general'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
        <div className="h-72 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            <Building2 className="h-5 w-5 text-primary" />
            Geral
          </h2>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Cadastro e identificação da empresa deste projeto
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Salvando...' : 'Salvar'}
        </button>
      </div>

      <section className="mt-6 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2">
          <Building2 className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Identificação
          </h3>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Nome da organização"
            value={name}
            onChange={setName}
            placeholder="Nome exibido no app"
          />
          <Field
            label="Nome fantasia"
            value={profile.tradeName}
            onChange={(value) => updateProfile('tradeName', value)}
            placeholder="Marca ou nome comercial"
          />
          <Field
            label="Razão social"
            value={profile.legalName}
            onChange={(value) => updateProfile('legalName', value)}
            placeholder="Razão social completa"
          />
          <Field
            label="CNPJ / documento"
            value={profile.taxId}
            onChange={(value) => updateProfile('taxId', value)}
            placeholder="00.000.000/0000-00"
          />
          <Field
            label="Segmento"
            value={profile.businessSegment}
            onChange={(value) => updateProfile('businessSegment', value)}
            placeholder="Ex: Educação, SaaS, Serviços"
          />
          <Field
            label="URL do logo"
            value={logoUrl}
            onChange={setLogoUrl}
            placeholder="https://..."
          />
        </div>
      </section>

      <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2">
          <Globe2 className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Presença e contato
          </h3>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Site"
            value={profile.website}
            onChange={(value) => updateProfile('website', value)}
            placeholder="https://empresa.com.br"
            icon={<Globe2 className="h-4 w-4" />}
          />
          <Field
            label="E-mail"
            value={profile.email}
            onChange={(value) => updateProfile('email', value)}
            placeholder="contato@empresa.com.br"
            icon={<Mail className="h-4 w-4" />}
          />
          <Field
            label="Telefone"
            value={profile.phone}
            onChange={(value) => updateProfile('phone', value)}
            placeholder="+55 11 99999-0000"
            icon={<Phone className="h-4 w-4" />}
          />
          <TextArea
            label="Links oficiais"
            value={linksText}
            onChange={setLinksText}
            rows={3}
            placeholder="Um link por linha"
          />
        </div>
      </section>

      <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2">
          <MapPin className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Endereço
          </h3>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field
              label="Endereço"
              value={profile.addressLine}
              onChange={(value) => updateProfile('addressLine', value)}
              placeholder="Rua, número, complemento"
            />
          </div>
          <Field
            label="Cidade"
            value={profile.city}
            onChange={(value) => updateProfile('city', value)}
            placeholder="Cidade"
          />
          <Field
            label="Estado"
            value={profile.state}
            onChange={(value) => updateProfile('state', value)}
            placeholder="UF ou estado"
          />
          <Field
            label="País"
            value={profile.country}
            onChange={(value) => updateProfile('country', value)}
            placeholder="País"
          />
        </div>
      </section>

      <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2">
          <Building2 className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Institucional
          </h3>
        </div>

        <div className="space-y-4">
          <TextArea
            label="Descrição da empresa"
            value={profile.description}
            onChange={(value) => updateProfile('description', value)}
            rows={4}
            maxLength={1200}
            placeholder="O que a empresa faz, para quem atende e qual é a proposta do projeto"
          />
          <TextArea
            label="Tom de voz da marca"
            value={profile.brandVoice}
            onChange={(value) => updateProfile('brandVoice', value)}
            rows={4}
            maxLength={1200}
            placeholder="Ex: direto, próximo, consultivo, técnico, descontraído"
          />
          <TextArea
            label="Observações internas"
            value={profile.internalNotes}
            onChange={(value) => updateProfile('internalNotes', value)}
            rows={4}
            maxLength={2000}
            placeholder="Notas administrativas sobre a empresa ou projeto"
          />
        </div>
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  icon,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  icon?: ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {label}
      </span>
      <span className="mt-1 flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 py-2 text-zinc-400 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary dark:border-zinc-700 dark:bg-zinc-800">
        {icon}
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
        />
      </span>
    </label>
  );
}

function TextArea({
  label,
  value,
  onChange,
  rows,
  placeholder,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {label}
      </span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-primary focus:ring-1 focus:ring-primary dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
      />
      {maxLength ? (
        <p className="mt-1 text-right text-[10px] text-zinc-400">
          {value.length} / {maxLength}
        </p>
      ) : null}
    </label>
  );
}
