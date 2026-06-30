import {
  IsInt,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export type TaskStatusInput = 'OPEN' | 'DONE' | 'CANCELED';
export type TaskPriorityInput = 'LOW' | 'MEDIUM' | 'HIGH';

export class CreateTaskDto {
  @IsString()
  @Length(1, 180)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsString()
  cardId!: string;

  @IsISO8601()
  dueAt!: string;

  @IsString()
  assignedToId!: string;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  priority?: TaskPriorityInput;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @Length(1, 180)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  priority?: TaskPriorityInput;

  @IsOptional()
  @IsIn(['OPEN', 'DONE', 'CANCELED'])
  status?: TaskStatusInput;
}

export class ListTasksQueryDto {
  @IsOptional()
  @IsString()
  cardId?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  mine?: 'true' | 'false';

  @IsOptional()
  @IsIn(['OPEN', 'DONE', 'CANCELED', 'ALL'])
  status?: TaskStatusInput | 'ALL';

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  priority?: TaskPriorityInput;

  @IsOptional()
  @IsString()
  pipelineId?: string;

  @IsOptional()
  @IsString()
  stageId?: string;

  @IsOptional()
  @IsIn(['overdue', 'today', 'upcoming'])
  bucket?: 'overdue' | 'today' | 'upcoming';

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
