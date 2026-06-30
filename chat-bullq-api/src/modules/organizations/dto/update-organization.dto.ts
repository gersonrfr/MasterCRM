import {
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class OrganizationCompanyProfileDto {
  @ApiPropertyOptional({ example: 'MasterCRM Tecnologia Ltda.' })
  @IsOptional()
  @IsString()
  @MaxLength(180)
  legalName?: string | null;

  @ApiPropertyOptional({ example: 'MasterCRM' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  tradeName?: string | null;

  @ApiPropertyOptional({ example: '12.345.678/0001-90' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  taxId?: string | null;

  @ApiPropertyOptional({ example: 'Tecnologia / SaaS' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  businessSegment?: string | null;

  @ApiPropertyOptional({ example: 'https://mastercrm.com.br' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  website?: string | null;

  @ApiPropertyOptional({ example: 'contato@mastercrm.com.br' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string | null;

  @ApiPropertyOptional({ example: '+55 11 99999-0000' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  phone?: string | null;

  @ApiPropertyOptional({ example: 'Av. Paulista, 1000' })
  @IsOptional()
  @IsString()
  @MaxLength(180)
  addressLine?: string | null;

  @ApiPropertyOptional({ example: 'Sao Paulo' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string | null;

  @ApiPropertyOptional({ example: 'SP' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  state?: string | null;

  @ApiPropertyOptional({ example: 'Brasil' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  country?: string | null;

  @ApiPropertyOptional({
    description: 'Descricao institucional curta da empresa.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1200)
  description?: string | null;

  @ApiPropertyOptional({
    description: 'Tom de comunicacao e posicionamento da marca.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1200)
  brandVoice?: string | null;

  @ApiPropertyOptional({
    description: 'Links oficiais da empresa ou projeto.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  officialLinks?: string[] | null;

  @ApiPropertyOptional({
    description: 'Observacoes internas sobre a empresa ou projeto.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  internalNotes?: string | null;
}

export class UpdateOrganizationDto {
  @ApiPropertyOptional({ example: 'My Company' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  logoUrl?: string | null;

  @ApiPropertyOptional({
    description:
      'Cadastro institucional da empresa/projeto. Salvo em settings.companyProfile.',
    type: OrganizationCompanyProfileDto,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => OrganizationCompanyProfileDto)
  companyProfile?: OrganizationCompanyProfileDto | null;

  // ─── AI settings ────────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Master kill switch for AI agents' })
  @IsOptional()
  @IsBoolean()
  aiEnabled?: boolean;

  @ApiPropertyOptional({ example: 'America/Sao_Paulo' })
  @IsOptional()
  @IsString()
  aiTimezone?: string;

  @ApiPropertyOptional({
    description:
      'Business hours by weekday. Object with monday..sunday keys, each {enabled, windows: [["09:00","18:00"]]}. Pass null to mean 24/7 (IA responde a qualquer hora).',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  aiBusinessHours?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description:
      'Message sent automatically when an inbound arrives outside business hours. Empty = no auto-reply.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  aiOutOfHoursMessage?: string;

  @ApiPropertyOptional({
    description:
      'When true, AI is auto-paused on a conversation as soon as a human sends a reply.',
  })
  @IsOptional()
  @IsBoolean()
  aiAutoDisableOnHuman?: boolean;

  @ApiPropertyOptional({
    description: 'Monthly LLM token cap across the org. null = unlimited.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  aiMonthlyTokenCap?: number;

  @ApiPropertyOptional({
    description:
      'Notas livres que entram no system prompt de TODOS os agentes da org. Use pra info que muda com frequência (regras de entrega de isca, horários de live, política de reembolso, talking points atuais). Empty = sem notas.',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(4000)
  aiBusinessNotes?: string | null;

  @ApiPropertyOptional({
    description:
      'Lista de domínios permitidos em URLs que a IA pode mandar (ex: ["bravy.co", "trivapp.com.br"]). Quando preenchida, runtime guard bloqueia qualquer link com host fora da lista — IA é forçada a reescrever sem link inventado. Vazia/null = permissivo (só warning). Match é por sufixo: "bravy.co" autoriza "members.bravy.co".',
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @IsString({ each: true })
  allowedUrlDomains?: string[] | null;

  // ─── Watchdog settings ──────────────────────────────────────────

  @ApiPropertyOptional({
    description:
      'Liga/desliga o watchdog de conversas presas. Quando ON, varre conversas onde IA travou ou humano abandonou e reativa atendimento.',
  })
  @IsOptional()
  @IsBoolean()
  watchdogEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      'Horário em que o watchdog atua. Mesmo formato de `aiBusinessHours`. null = roda 24/7.',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  watchdogBusinessHours?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description:
      'Parâmetros do watchdog: `{ delayBotMin, delayPendingMin, delayHumanIdleMin, maxAttempts }`. null = usa defaults (15, 15, 60, 3).',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  watchdogConfig?: WatchdogConfigDto | null;
}

export interface WatchdogConfigDto {
  /// Minutos sem resposta com status=BOT antes de reativar IA.
  delayBotMin?: number;
  /// Minutos sem resposta com status=PENDING antes de IA assumir.
  delayPendingMin?: number;
  /// Minutos sem resposta com status=OPEN (humano atribuído) antes de IA reassumir.
  delayHumanIdleMin?: number;
  /// Tentativas antes de marcar como `isStuck` e parar de tentar IA.
  maxAttempts?: number;
}
