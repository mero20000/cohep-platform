import {
  IsArray, IsString, IsUUID, IsEnum, IsOptional, ValidateNested,
  IsNumber, Min, Max, IsBoolean, MaxLength, ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class AttendanceRecordInputDto {
  @IsUUID()
  studentId: string;

  @IsEnum(['present', 'absent', 'late', 'excused', 'unmarked'])
  status: string;

  @IsEnum(['completed', 'partial', 'not_submitted', 'not_assigned'])
  @IsOptional()
  homeworkStatus?: string;

  @IsNumber()
  @Min(0)
  @Max(5)
  @IsOptional()
  behavior?: number;

  @IsNumber()
  @Min(0)
  @Max(5)
  @IsOptional()
  participation?: number;

  @IsBoolean()
  @IsOptional()
  attendedLiturgy?: boolean;

  // null explicitly clears an existing note; undefined leaves it untouched.
  @IsString()
  @IsOptional()
  note?: string | null;
}

export class ServantRecordInputDto {
  @IsUUID()
  servantId: string;

  // 'unmarked' removes this servant's saved record for the session (a row toggled back off).
  @IsEnum(['present', 'late', 'absent', 'excused', 'unmarked'])
  status: 'present' | 'late' | 'absent' | 'excused' | 'unmarked';

  // null explicitly clears an existing note; undefined leaves it untouched.
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  note?: string | null;
}

/** Most servant entries one save may carry (a school's whole roster, with room to spare). */
export const MAX_SERVANT_RECORDS = 200;

export class MarkAttendanceDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AttendanceRecordInputDto)
  records: AttendanceRecordInputDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SERVANT_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => ServantRecordInputDto)
  servantRecords?: ServantRecordInputDto[];

  @IsUUID()
  recordedBy: string;
}

export class FinalizeAttendanceDto {
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AttendanceRecordInputDto)
  records?: AttendanceRecordInputDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SERVANT_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => ServantRecordInputDto)
  servantRecords?: ServantRecordInputDto[];

  @IsUUID()
  @IsOptional()
  recordedBy?: string;

  // Deprecated and ignored: students still unmarked at finalize are always saved as absent.
  @IsBoolean()
  @IsOptional()
  allowUnmarked?: boolean;
}
