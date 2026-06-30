import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BroadcastAudienceDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  contactIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pipelineId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  stageId?: string;

  @ApiPropertyOptional({ default: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}

export class PreviewBroadcastDto {
  @ApiProperty()
  @IsString()
  channelId: string;

  @ApiPropertyOptional({ type: BroadcastAudienceDto })
  @IsOptional()
  @IsObject()
  audience?: BroadcastAudienceDto;
}

export class CreateBroadcastDto extends PreviewBroadcastDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty()
  @IsString()
  templateId: string;

  @ApiProperty({
    description:
      'Payload do template no formato da Meta: { name, language, components? }.',
  })
  @IsObject()
  template: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  previewText?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  startNow?: boolean;

  @ApiPropertyOptional({
    default: 30,
    description:
      'Intervalo mínimo, em segundos, entre um destinatário e outro.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  sendDelayMinSeconds?: number;

  @ApiPropertyOptional({
    default: 90,
    description:
      'Intervalo máximo, em segundos, entre um destinatário e outro.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(900)
  sendDelayMaxSeconds?: number;

  @ApiPropertyOptional({
    default: 60,
    description:
      'Limite aproximado de destinatários por hora nesse canal/campanha.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  maxPerHour?: number;

  @ApiPropertyOptional({
    default: 300,
    description:
      'Limite aproximado de destinatários por dia nessa campanha.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  maxPerDay?: number;

  @ApiPropertyOptional({
    default: '08:00',
    description: 'Início da janela diária de envio no formato HH:mm.',
  })
  @IsOptional()
  @IsString()
  sendWindowStart?: string;

  @ApiPropertyOptional({
    default: '18:00',
    description: 'Fim da janela diária de envio no formato HH:mm.',
  })
  @IsOptional()
  @IsString()
  sendWindowEnd?: string;

  @ApiPropertyOptional({
    default: 'America/Sao_Paulo',
    description: 'Fuso da janela diária de envio.',
  })
  @IsOptional()
  @IsString()
  sendWindowTimezone?: string;

  @ApiPropertyOptional({
    default: 25,
    description:
      'Percentual de falha a partir do qual a campanha deve ser considerada insegura.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pauseOnFailureRatePercent?: number;
}


export class BroadcastDetailsQueryDto {
  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  recipientLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  recipientCursor?: string;
}
