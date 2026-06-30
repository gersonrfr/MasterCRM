import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Allow,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateWhatsAppTemplateDto {
  @ApiProperty({
    example: 'boas_vindas_lead',
    description:
      'Nome tecnico do template na Meta. Use letras minusculas, numeros e underscore.',
  })
  @IsString()
  @MaxLength(512)
  @Matches(/^[a-z0-9_]+$/, {
    message: 'name must use only lowercase letters, numbers and underscore',
  })
  name!: string;

  @ApiProperty({ enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'] })
  @IsString()
  @IsIn(['MARKETING', 'UTILITY', 'AUTHENTICATION'])
  category!: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';

  @ApiProperty({ example: 'pt_BR' })
  @IsString()
  @MaxLength(16)
  language!: string;

  @ApiPropertyOptional({
    description:
      'Formato de parametros aceito pela Meta. O padrao legado usa POSITIONAL.',
    enum: ['POSITIONAL', 'NAMED'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['POSITIONAL', 'NAMED'])
  parameterFormat?: 'POSITIONAL' | 'NAMED';

  @ApiProperty({
    description:
      'Componentes do template no formato da Meta: HEADER, BODY, FOOTER, BUTTONS.',
    example: [
      {
        type: 'BODY',
        text: 'Oi {{1}}, tudo bem? Posso te ajudar com seu atendimento.',
        example: { body_text: [['Bruno']] },
      },
    ],
  })
  @IsArray()
  @Allow()
  components!: Array<Record<string, unknown>>;
}
