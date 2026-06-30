import {
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { API_KEY_SCOPES } from '../api-keys.service';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Claude Code MCP' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiProperty({ required: false, example: '2027-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiProperty({ required: false, enum: API_KEY_SCOPES, isArray: true })
  @IsOptional()
  @IsArray()
  @IsIn(API_KEY_SCOPES, { each: true })
  scopes?: string[];
}
