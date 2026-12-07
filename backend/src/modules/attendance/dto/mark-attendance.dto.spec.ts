import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FinalizeAttendanceDto, MarkAttendanceDto } from './mark-attendance.dto';

const ID = '3f2b8c1e-5d4a-4e7b-9c0a-1b2c3d4e5f60';

describe('servantRecords status validation', () => {
  const mark = (status: string) =>
    plainToInstance(MarkAttendanceDto, { records: [], recordedBy: ID, servantRecords: [{ servantId: ID, status }] });
  const finalize = (status: string) =>
    plainToInstance(FinalizeAttendanceDto, { servantRecords: [{ servantId: ID, status }] });

  it.each(['present', 'late', 'absent', 'excused', 'unmarked'])("Mark and Finalize DTOs accept '%s'", async (status) => {
    expect(await validate(mark(status))).toEqual([]);
    expect(await validate(finalize(status))).toEqual([]);
  });

  it('still rejects an unknown status', async () => {
    expect(await validate(mark('maybe'))).not.toEqual([]);
    expect(await validate(finalize('maybe'))).not.toEqual([]);
  });
});

describe('servantRecords size limits', () => {
  const entry = (note?: unknown) => ({ servantId: ID, status: 'present', ...(note === undefined ? {} : { note }) });
  const mark = (servantRecords: unknown[]) => plainToInstance(MarkAttendanceDto, { records: [], recordedBy: ID, servantRecords });
  const finalize = (servantRecords: unknown[]) => plainToInstance(FinalizeAttendanceDto, { servantRecords });

  it('accepts a note of exactly 1000 chars and rejects 1001', async () => {
    expect(await validate(mark([entry('x'.repeat(1000))]))).toEqual([]);
    expect(await validate(finalize([entry('x'.repeat(1000))]))).toEqual([]);
    expect(await validate(mark([entry('x'.repeat(1001))]))).not.toEqual([]);
    expect(await validate(finalize([entry('x'.repeat(1001))]))).not.toEqual([]);
  });

  it('still accepts a null note (clears it)', async () => {
    expect(await validate(mark([entry(null)]))).toEqual([]);
  });

  it('accepts 200 servant records and rejects 201 on both DTOs', async () => {
    const many = (n: number) => Array.from({ length: n }, () => entry());
    expect(await validate(mark(many(200)))).toEqual([]);
    expect(await validate(finalize(many(200)))).toEqual([]);
    expect(await validate(mark(many(201)))).not.toEqual([]);
    expect(await validate(finalize(many(201)))).not.toEqual([]);
  });
});
