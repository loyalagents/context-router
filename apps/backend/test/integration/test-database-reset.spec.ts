import { randomBytes } from 'node:crypto';
import { getPrismaClient, resetDb } from '../setup/test-db';

it('refuses cross-schema dependencies and preserves inherited rows and migration history', async () => {
  const db = getPrismaClient();
  // Only locally generated identifiers are interpolated into the fixture SQL.
  const schema = `reset_${randomBytes(12).toString('hex')}`;
  const parent = `public.${schema}`;
  const child = `${schema}.child`;
  const ref = `${schema}.ref`;
  const execute = (sql: string) => db.$executeRawUnsafe(sql);
  const rows = (table: string) =>
    db.$queryRawUnsafe(`SELECT id FROM ONLY ${table} ORDER BY id`);
  const history = () =>
    db.$queryRaw`SELECT * FROM public._prisma_migrations ORDER BY id`;
  const migrations = await history();
  expect(migrations).not.toHaveLength(0);
  const seeded = await db.preferenceDefinition.count();
  expect(seeded).toBeGreaterThan(0);

  // Commit the fixture before resetDb opens its own transaction.
  await db.$transaction([
    execute(`CREATE SCHEMA ${schema}`),
    execute(`CREATE TABLE ${parent} (id integer PRIMARY KEY)`),
    execute(`CREATE TABLE ${child} () INHERITS (${parent})`),
    execute(
      `CREATE TABLE ${ref} (id integer CONSTRAINT parent_fk REFERENCES ${parent})`,
    ),
    execute(`INSERT INTO ${parent} VALUES (1)`),
    execute(`INSERT INTO ${child} VALUES (2)`),
    execute(`INSERT INTO ${ref} VALUES (1)`),
  ]);
  try {
    // PostgreSQL refuses to truncate a table referenced by an unlisted table.
    await expect(resetDb()).rejects.toMatchObject({
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '0A000' } } },
    });
    expect(await db.preferenceDefinition.count()).toBe(seeded);
    expect(await rows(parent)).toEqual([{ id: 1 }]);
    expect(await rows(child)).toEqual([{ id: 2 }]);
    expect(await rows(ref)).toEqual([{ id: 1 }]);
    expect(await history()).toEqual(migrations);

    await execute(`ALTER TABLE ${ref} DROP CONSTRAINT parent_fk`);
    await resetDb();
    expect(await db.preferenceDefinition.count()).toBe(0);
    expect(await rows(parent)).toEqual([]);
    expect(await rows(child)).toEqual([{ id: 2 }]);
    expect(await rows(ref)).toEqual([{ id: 1 }]);
    expect(await history()).toEqual(migrations);
  } finally {
    await db.$transaction([
      execute(`DROP TABLE ${ref}, ${child}`),
      execute(`DROP TABLE ${parent}`),
      execute(`DROP SCHEMA ${schema}`),
    ]);
  }
});
