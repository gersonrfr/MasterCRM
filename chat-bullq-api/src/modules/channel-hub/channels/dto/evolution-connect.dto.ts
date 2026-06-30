import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class EvolutionConnectDto {
  @ApiPropertyOptional({
    description: 'Número do dono da instância, com DDI, para pareamento por código quando suportado.',
    example: '5581999999999',
  })
  @IsOptional()
  @IsString()
  number?: string;
}
