import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateServantFollowUpDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
