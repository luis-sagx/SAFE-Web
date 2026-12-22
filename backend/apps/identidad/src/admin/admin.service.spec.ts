import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { compare } from 'bcrypt';
import { AdminService } from './admin.service';
import type { PrismaService } from '../prisma/prisma.service';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    createdAt: new Date('2026-01-02T12:00:00.000Z'),
    nombre: 'Ana',
    apellido: 'Pérez',
    email: 'ana@ejemplo.com',
    disabledAt: null,
    ...overrides,
  };
}

/// Mock mínimo: cada test pasa las funciones de Prisma que necesita. El
/// `ConfigService` es un valor fijo cualquiera: los fixtures de este archivo
/// son texto plano sin el prefijo "v1:", así que `decryptOptional()` los
/// deja pasar tal cual sin necesitar la clave real.
function service(prisma: Partial<Record<string, unknown>>) {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== 'object') return value;
    const result = value as Record<string, unknown>;
    if ('nombre' in result || 'apellido' in result || 'email' in result) {
      const { nombre, apellido, email, ...account } = result;
      return { ...account, profile: { nombre, apellido, email } };
    }
    return value;
  };
  const delegate = Object.fromEntries(
    Object.entries(prisma).map(([name, operation]) => [
      name,
      typeof operation === 'function'
        ? async (...args: unknown[]) => {
            const invoke = operation as (...values: unknown[]) => unknown;
            return normalize(await invoke(...args));
          }
        : operation,
    ]),
  );
  const client = {
    account: delegate,
    certificate: { findMany: () => Promise.resolve([]) },
    $queryRaw: delegate.$queryRaw ?? (() => Promise.resolve([])),
  } as Record<string, unknown>;
  client.$transaction = (fn: (tx: unknown) => Promise<unknown>) => fn(client);
  return new AdminService(
    client as unknown as PrismaService,
    {
      getOrThrow: (name: string) =>
        name === 'PII_ENCRYPTION_KEY'
          ? Buffer.alloc(32, 1).toString('base64')
          : 'pepper-de-prueba',
    } as unknown as ConfigService,
  );
}

describe('AdminService.listar', () => {
  it('solo pide participantes y marca activo desde disabledAt', async () => {
    let whereReceived: unknown;
    const admin = service({
      findMany: (args: { where: unknown }) => {
        whereReceived = args.where;
        return Promise.resolve([
          row(),
          row({ id: 'p2', nombre: 'Zoe', disabledAt: new Date() }),
        ]);
      },
    });

    const list = await admin.list();

    expect(whereReceived).toEqual({ role: { code: 'PARTICIPANT' } });
    expect(list[0]).toMatchObject({ id: 'p1', activo: true });
    // La fecha de alta está autorizada en la tabla de cuentas; el seudónimo
    // sigue fuera de esta respuesta para no enlazar la vista con resultados.
    expect(list[0]).toMatchObject({ createdAt: '2026-01-02T12:00:00.000Z' });
    expect(list[0]).not.toHaveProperty('seudonimo');
    expect(list[1]).toMatchObject({ id: 'p2', activo: false });
    // Nunca sale cédula ni hash.
    expect(JSON.stringify(list)).not.toContain('passwordHash');
    expect(JSON.stringify(list)).not.toContain('cedula');
  });
});

describe('AdminService.cambiarEstado', () => {
  it('desactiva fijando disabledAt', async () => {
    let receivedData: { disabledAt: Date | null } | undefined;
    const admin = service({
      findFirst: () => Promise.resolve(row()),
      update: (args: { data: { disabledAt: Date | null } }) => {
        receivedData = args.data;
        return Promise.resolve(row({ disabledAt: args.data.disabledAt }));
      },
    });

    const res = await admin.changeStatus('p1', false);

    expect(receivedData?.disabledAt).toBeInstanceOf(Date);
    expect(res.activo).toBe(false);
  });

  it('404 si el id no es de un participante', async () => {
    const admin = service({ findFirst: () => Promise.resolve(null) });
    await expect(admin.changeStatus('sup', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('reactiva limpiando disabledAt', async () => {
    let receivedData: { disabledAt: Date | null } | undefined;
    const admin = service({
      findFirst: () => Promise.resolve(row({ disabledAt: new Date() })),
      update: (args: { data: { disabledAt: Date | null } }) => {
        receivedData = args.data;
        return Promise.resolve(row({ disabledAt: args.data.disabledAt }));
      },
    });

    const res = await admin.changeStatus('p1', true);

    expect(receivedData?.disabledAt).toBeNull();
    expect(res.activo).toBe(true);
  });
});

describe('AdminService orden', () => {
  it('ordena alfabéticamente por nombre ya descifrado', async () => {
    const admin = service({
      findMany: () =>
        Promise.resolve([
          row({ id: 'a', nombre: 'Zoe' }),
          row({ id: 'b', nombre: 'álvaro' }),
          row({ id: 'c', nombre: 'Beto' }),
        ]),
    });

    const list = await admin.list();

    expect(list.map((p) => p.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('AdminService.resetPassword', () => {
  it('devuelve una contraseña nueva y guarda su hash, no el claro', async () => {
    let storedHash: string | undefined;
    const admin = service({
      findFirst: () => Promise.resolve(row()),
      update: (args: { data: { passwordHash: string } }) => {
        storedHash = args.data.passwordHash;
        return Promise.resolve(row());
      },
    });

    const { password } = await admin.resetPassword('p1');

    expect(password).toHaveLength(12);
    expect(storedHash).toBeDefined();
    expect(storedHash).not.toContain(password);
    expect(await compare(password, storedHash as string)).toBe(true);
  });

  // Issue #256: un restablecimiento por correo incrementa tokenVersion para
  // cerrar sesiones abiertas en otros dispositivos; uno hecho por un
  // supervisor es el mismo tipo de evento y debe tener el mismo efecto.
  it('también incrementa tokenVersion, para cerrar sesiones ya abiertas', async () => {
    let updateData: Record<string, unknown> | undefined;
    const admin = service({
      findFirst: () => Promise.resolve(row()),
      update: ({ data }: { data: Record<string, unknown> }) => {
        updateData = data;
        return Promise.resolve(row());
      },
    });

    await admin.resetPassword('p1');

    expect(updateData?.tokenVersion).toEqual({ increment: 1 });
  });

  it('con rol TRAINER solo busca cuentas de tester', async () => {
    let whereReceived: unknown;
    const admin = service({
      findFirst: (args: { where: unknown }) => {
        whereReceived = args.where;
        return Promise.resolve(row());
      },
      update: () => Promise.resolve(row()),
    });

    await admin.resetPassword('t1', 'TRAINER');

    expect(whereReceived).toEqual({ id: 't1', role: { code: 'TRAINER' } });
  });

  it('da 404 si la cuenta no es del rol pedido', async () => {
    const admin = service({ findFirst: () => Promise.resolve(null) });

    await expect(admin.resetPassword('p1', 'TRAINER')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('AdminService.eliminar', () => {
  it('borra a un participante', async () => {
    let deleted: unknown;
    const admin = service({
      findFirst: () => Promise.resolve({ id: 'p1' }),
      delete: (args: { where: unknown }) => {
        deleted = args.where;
        return Promise.resolve(row());
      },
    });

    await admin.delete('p1');
    expect(deleted).toEqual({ id: 'p1' });
  });

  it('404 si el id no es de un participante (p.ej. un supervisor)', async () => {
    const admin = service({ findFirst: () => Promise.resolve(null) });
    await expect(admin.delete('sup')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.formadores', () => {
  it('bloquea por huella y comprueba unicidad antes de crear un TRAINER', async () => {
    const events: string[] = [];
    const admin = service({
      $queryRaw: () => {
        events.push('lock');
        return Promise.resolve([]);
      },
      findFirst: () => {
        events.push('lookup');
        return Promise.resolve(null);
      },
      create: () => {
        events.push('create');
        return Promise.resolve(row());
      },
    });

    await admin.createTrainer({
      nombre: 'Lucía',
      apellido: 'Mena',
      email: 'lucia@espe.edu.ec',
    });

    expect(events).toEqual(['lock', 'lookup', 'create']);
  });

  it('crea un TRAINER con datos protegidos y devuelve una contraseña inicial una sola vez', async () => {
    let created: Record<string, unknown> | undefined;
    const admin = service({
      findFirst: () => Promise.resolve(null),
      create: ({ data }: { data: Record<string, unknown> }) => {
        created = data;
        return Promise.resolve(row({ ...data, role: 'TRAINER' }));
      },
    });

    const result = await admin.createTrainer({
      nombre: 'Lucía',
      apellido: 'Mena',
      email: 'lucia@espe.edu.ec',
    });

    expect(result.password).toHaveLength(12);
    expect(created).toMatchObject({ role: { connect: { code: 'TRAINER' } } });
    const profile = (created?.profile as { create: Record<string, unknown> })
      .create;
    expect(profile.nombre).toMatch(/^v1:/);
    expect(profile.apellido).toMatch(/^v1:/);
    expect(profile.email).toMatch(/^v1:/);
    expect(profile.emailHash).toBeDefined();
    expect(created?.passwordHash).not.toBe(result.password);
  });

  it('rechaza crear un TRAINER con un correo que ya pertenece a una cuenta', async () => {
    const admin = service({
      findFirst: () => Promise.resolve({ id: 'exists' }),
    });

    await expect(
      admin.createTrainer({
        nombre: 'Lucía',
        apellido: 'Mena',
        email: 'lucia@espe.edu.ec',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lista exclusivamente las cuentas TRAINER', async () => {
    let whereReceived: unknown;
    const admin = service({
      findMany: (args: { where: unknown }) => {
        whereReceived = args.where;
        return Promise.resolve([row()]);
      },
    });

    const trainers = await admin.listTrainers();

    expect(whereReceived).toEqual({ role: { code: 'TRAINER' } });
    expect(trainers[0]).toMatchObject({ id: 'p1', activo: true });
  });

  it('solo cambia el estado de una cuenta TRAINER', async () => {
    let whereReceived: unknown;
    const admin = service({
      findFirst: (args: { where: unknown }) => {
        whereReceived = args.where;
        return Promise.resolve(row());
      },
      update: () => Promise.resolve(row({ disabledAt: new Date() })),
    });

    await admin.changeTrainerStatus('t1', false);

    expect(whereReceived).toEqual({ id: 't1', role: { code: 'TRAINER' } });
  });
});
