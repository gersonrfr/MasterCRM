import { IsEnum, IsString, IsOptional, IsObject, IsIn } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ChannelType } from '@prisma/client';

export class CreateChannelDto {
  @ApiProperty({ enum: ChannelType })
  @IsEnum(ChannelType)
  type: ChannelType;

  @ApiProperty({ example: 'WhatsApp Principal' })
  @IsString()
  name: string;

  @ApiProperty({
    description: 'Provider credentials (token for Zappfy, baseUrl/instanceName/apikey for Evolution, accessToken/phoneNumberId for WhatsApp Official)',
    example: { baseUrl: 'http://evolution.railway.internal:8080', instanceName: 'main', apikey: 'evolution-instance-token' },
  })
  @IsObject()
  config: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @ApiPropertyOptional({ enum: ['ORG', 'PRIVATE'] })
  @IsOptional()
  @IsIn(['ORG', 'PRIVATE'])
  visibility?: 'ORG' | 'PRIVATE';
}
