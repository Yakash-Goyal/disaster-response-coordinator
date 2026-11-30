import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool';
import { USER_ROLES } from '../../domain';
import { requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { badRequest, conflict, notFound } from '../../utils/httpError';
import { disconnectUser } from '../../realtime/socket';
import { logAudit } from '../audit/audit.service';

/**
 * USER MANAGEMENT (SRS 2, admin only): add accounts, change roles, link a
 * responder to the unit they crew, reset passwords, and switch accounts off
 * (never deleted, so the audit trail keeps every name).
 */
export const usersRouter = Router();

usersRouter.use(requireRole('admin'));

const idParam = z.object({ id: z.coerce.number().int().positive() });
const password = z.string().min(8, 'The password must be at least 8 characters').max(100);

const USER_COLUMNS = `
  u.id, u.name, u.email, u.role, u.active, u.resource_id AS "resourceId", r.code AS "resourceCode",
  u.created_at AS "createdAt"`;

async function getUser(id: number) {
  const [user] = await query(`SELECT ${USER_COLUMNS} FROM users u LEFT JOIN resources r ON r.id = u.resource_id WHERE u.id = $1`, [id]);
  if (!user) throw notFound(`User #${id} was not found.`);
  return user;
}

/** Only responders crew a unit; the unit must exist and not be a shelter. */
async function checkUnit(role: string, resourceId: number | null | undefined): Promise<number | null> {
  if (role !== 'responder' || !resourceId) return null;
  const [unit] = await query<{ type: string }>('SELECT type FROM resources WHERE id = $1', [resourceId]);
  if (!unit) throw badRequest('That unit does not exist.');
  if (unit.type === 'shelter') throw badRequest('A responder cannot be linked to a shelter.');
  return resourceId;
}

/** GET /api/users */
usersRouter.get('/', async (_req, res) => {
  res.json({
    users: await query(`SELECT ${USER_COLUMNS} FROM users u LEFT JOIN resources r ON r.id = u.resource_id ORDER BY u.role, u.name`),
  });
});

/** POST /api/users  { name, email, role, password, resourceId? } */
usersRouter.post('/', async (req, res) => {
  const input = validate(
    z.object({
      name: z.string().trim().min(2, 'Name is too short').max(80),
      email: z.string().trim().toLowerCase().email('Please enter a valid email address'),
      role: z.enum(USER_ROLES),
      password,
      resourceId: z.number().int().positive().nullable().optional(),
    }),
    req.body,
  );
  const taken = await query('SELECT 1 FROM users WHERE email = $1', [input.email]);
  if (taken.length) throw conflict(`Another account already uses ${input.email}.`);

  const resourceId = await checkUnit(input.role, input.resourceId);
  const hash = await bcrypt.hash(input.password, 10);
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO users (name, email, password_hash, role, resource_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.name, input.email, hash, input.role, resourceId],
  );
  await logAudit({
    actorType: 'human', actorName: req.user!.name, action: 'user.created', entityType: 'user', entityId: id,
    summary: `Added the account ${input.email} (${input.role}).`,
  });
  res.status(201).json({ user: await getUser(id) });
});

/** PUT /api/users/:id  { name, role, resourceId? } */
usersRouter.put('/:id', async (req, res) => {
  const { id } = validate(idParam, req.params);
  const input = validate(
    z.object({
      name: z.string().trim().min(2, 'Name is too short').max(80),
      role: z.enum(USER_ROLES),
      resourceId: z.number().int().positive().nullable().optional(),
    }),
    req.body,
  );
  const before = await getUser(id);
  if (id === req.user!.id && input.role !== 'admin') {
    throw badRequest('You cannot remove your own admin role. Ask another admin to do it.');
  }
  const resourceId = await checkUnit(input.role, input.resourceId);
  await query('UPDATE users SET name = $2, role = $3, resource_id = $4 WHERE id = $1', [id, input.name, input.role, resourceId]);
  // Open screens reconnect and join the rooms of the new role.
  if (input.role !== before.role) disconnectUser(id);
  await logAudit({
    actorType: 'human', actorName: req.user!.name, action: 'user.updated', entityType: 'user', entityId: id,
    summary: `Updated the account ${before.email}.`,
    details: { before: { name: before.name, role: before.role, resourceId: before.resourceId }, after: { ...input, resourceId } },
  });
  res.json({ user: await getUser(id) });
});

/** POST /api/users/:id/password  { password } */
usersRouter.post('/:id/password', async (req, res) => {
  const { id } = validate(idParam, req.params);
  const input = validate(z.object({ password }), req.body);
  const user = await getUser(id);
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, await bcrypt.hash(input.password, 10)]);
  await logAudit({
    actorType: 'human', actorName: req.user!.name, action: 'user.password_reset', entityType: 'user', entityId: id,
    summary: `Set a new password for ${user.email}.`,
  });
  res.json({ user });
});

/** POST /api/users/:id/deactivate  and  /activate */
for (const action of ['deactivate', 'activate'] as const) {
  usersRouter.post(`/:id/${action}`, async (req, res) => {
    const { id } = validate(idParam, req.params);
    if (action === 'deactivate' && id === req.user!.id) throw badRequest('You cannot switch off your own account.');
    const user = await getUser(id);
    await query('UPDATE users SET active = $2 WHERE id = $1', [id, action === 'activate']);
    if (action === 'deactivate') disconnectUser(id); // stop live updates at once
    await logAudit({
      actorType: 'human', actorName: req.user!.name, action: `user.${action}d`, entityType: 'user', entityId: id,
      summary: `${action === 'activate' ? 'Switched on' : 'Switched off'} the account ${user.email}.`,
    });
    res.json({ user: await getUser(id) });
  });
}
