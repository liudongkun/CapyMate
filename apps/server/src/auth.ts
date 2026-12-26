import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";
import { AppError } from "./errors.ts";

export type UserRole = "admin" | "user";
export type UserStatus = "active" | "disabled";

export interface UserRecord {
  id: string; // normalized lowercase username
  userId: string; // stable tenant owner key: "user:<uuid>"
  displayName: string;
  role: UserRole;
  status: UserStatus;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface PublicUser {
  username: string;
  userId: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastLoginAt?: string;
}

interface SessionRecord {
  id: string;
  owner: string;
  username?: string;
  role?: UserRole;
  expiresAt: number;
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const USERNAME_RE = /^[a-z0-9][a-z0-9._@-]{2,31}$/;
const SESSION_TTL_USER_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TTL_LEGACY_MS = 24 * 60 * 60 * 1000;

function scryptAsync(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export function normalizeUsername(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(normalized)) {
    throw new AppError("Username must be 3-32 characters (letters, numbers, ., _, @, or -).", 422);
  }
  return normalized;
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) {
    throw new AppError("Password must be at least 8 characters.", 422);
  }
  if (password.length > 200) {
    throw new AppError("Password is too long.", 422);
  }
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt:${salt.toString("hex")}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (salt.length === 0 || expected.length !== 64) return false;
  const derived = await scryptAsync(password, salt, expected.length);
  return timingSafeEqual(expected, derived);
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    username: user.id,
    userId: user.userId,
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt } : {}),
  };
}

function safeEqualText(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

export class Auth {
  constructor(
    private readonly db: Store,
    private readonly config: Config,
    private readonly signingKey: string,
  ) {}

  async authConfig() {
    const users = await this.db.list<UserRecord>("system", "users");
    const hasUsers = users.length > 0;
    return {
      mode: this.config.mode,
      allowSignup: !hasUsers || this.config.allowSignup !== false,
      inviteRequired: hasUsers && Boolean(this.config.signupInviteCode),
      hasUsers,
    };
  }

  private async issueSession(owner: string, username?: string, role?: UserRole, ttlMs?: number) {
    const token = randomBytes(32).toString("base64url");
    await this.db.put<SessionRecord>("system", "sessions", {
      id: digest(token).toString("hex"),
      owner,
      ...(username ? { username } : {}),
      ...(role ? { role } : {}),
      expiresAt: Date.now() + (ttlMs ?? SESSION_TTL_USER_MS),
    });
    return token;
  }

  /** Legacy single-workspace access key login (kept for backward compatibility & existing tests). */
  async session(accessKey?: string) {
    if (
      this.config.mode === "live" &&
      (!accessKey || !this.config.accessKey || !safeEqualText(accessKey, this.config.accessKey))
    )
      throw new AppError("Access key is incorrect", 401);
    const token = await this.issueSession(
      "local-user",
      "local-admin",
      "admin",
      SESSION_TTL_LEGACY_MS,
    );
    return { token, mode: this.config.mode };
  }

  async register(input: {
    username: string;
    password: string;
    displayName?: string;
    inviteCode?: string;
  }) {
    const username = normalizeUsername(input.username);
    const existingUsers = await this.db.list<UserRecord>("system", "users");
    const hasUsers = existingUsers.length > 0;

    if (hasUsers) {
      if (this.config.allowSignup === false) {
        throw new AppError("Registration is closed. Ask an admin to create your account.", 403);
      }
      if (
        this.config.signupInviteCode &&
        (!input.inviteCode || !safeEqualText(input.inviteCode.trim(), this.config.signupInviteCode))
      ) {
        throw new AppError("Invalid invite code.", 403);
      }
    }

    const passwordHash = await hashPassword(input.password);
    // Atomic sentinel claim avoids two concurrent signups both becoming admin.
    const wonFirstAdmin = await this.db.insertIfAbsent("system", "auth-meta", {
      id: "first-admin",
      username,
      claimedAt: new Date().toISOString(),
    });
    const role: UserRole = wonFirstAdmin ? "admin" : "user";
    const now = new Date().toISOString();
    const record: UserRecord = {
      id: username,
      userId: `user:${randomUUID()}`,
      displayName: (input.displayName?.trim() || username).slice(0, 64),
      role,
      status: "active",
      passwordHash,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    const inserted = await this.db.insertIfAbsent<UserRecord>("system", "users", record);
    if (!inserted) {
      throw new AppError("That username is already registered.", 409);
    }
    const token = await this.issueSession(inserted.userId, inserted.id, inserted.role);
    return { token, mode: this.config.mode, user: toPublicUser(inserted) };
  }

  async login(input: { username: string; password: string }) {
    const username = normalizeUsername(input.username);
    const user = await this.db.get<UserRecord>("system", "users", username);
    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new AppError("Incorrect username or password.", 401);
    }
    if (user.status !== "active") {
      throw new AppError("This account has been disabled.", 403);
    }
    const now = new Date().toISOString();
    const updated =
      (await this.db.compareAndSwap<UserRecord>(
        "system",
        "users",
        username,
        { userId: user.userId },
        { lastLoginAt: now, updatedAt: now },
      )) ?? user;
    const token = await this.issueSession(updated.userId, updated.id, updated.role);
    return { token, mode: this.config.mode, user: toPublicUser(updated) };
  }

  private async readSession(authorization?: string): Promise<SessionRecord> {
    if (!authorization?.startsWith("Bearer ")) throw new AppError("Sign in to OpenFuse", 401);
    const id = digest(authorization.slice(7)).toString("hex");
    const session = await this.db.get<SessionRecord>("system", "sessions", id);
    if (!session || session.expiresAt < Date.now()) {
      // Expired sessions can never be valid again, so drop the row instead of keeping it forever.
      // Best-effort: a failed cleanup must not turn the rejection into a 5xx.
      if (session) await this.db.remove("system", "sessions", id).catch(() => {});
      throw new AppError("Session expired. Sign in again.", 401);
    }
    return session;
  }

  async owner(authorization?: string) {
    const session = await this.readSession(authorization);
    return session.owner;
  }

  async identity(authorization?: string) {
    const session = await this.readSession(authorization);
    if (session.owner === "local-user" && !session.username?.startsWith("user:")) {
      return {
        owner: session.owner,
        username: session.username ?? "local-admin",
        displayName: "Admin",
        role: "admin" as UserRole,
        status: "active" as UserStatus,
        mode: this.config.mode,
      };
    }
    if (session.username) {
      const user = await this.db.get<UserRecord>("system", "users", session.username);
      if (user?.status !== "active") {
        throw new AppError("This account has been disabled.", 403);
      }
      return {
        owner: user.userId,
        username: user.id,
        displayName: user.displayName,
        role: user.role,
        status: user.status,
        mode: this.config.mode,
      };
    }
    return {
      owner: session.owner,
      username: session.owner,
      displayName: "User",
      role: (session.role ?? "user") as UserRole,
      status: "active" as UserStatus,
      mode: this.config.mode,
    };
  }

  async requireAdmin(authorization?: string) {
    const me = await this.identity(authorization);
    if (me.role !== "admin") throw new AppError("Admin access required.", 403);
    return me;
  }

  async revokeSessionsForOwner(owner: string, keepAuthorization?: string) {
    const keepId = keepAuthorization?.startsWith("Bearer ")
      ? digest(keepAuthorization.slice(7)).toString("hex")
      : undefined;
    const sessions = await this.db.list<SessionRecord>("system", "sessions");
    for (const session of sessions) {
      if (session.owner === owner && session.id !== keepId) {
        await this.db.remove("system", "sessions", session.id);
      }
    }
  }

  async changePassword(
    authorization: string | undefined,
    currentPassword: string,
    newPassword: string,
  ) {
    const me = await this.identity(authorization);
    if (me.owner === "local-user") {
      throw new AppError(
        "The single-workspace access key is configured via OPENFUSE_ACCESS_KEY on the server.",
        409,
      );
    }
    const user = await this.db.get<UserRecord>("system", "users", me.username);
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new AppError("Current password is incorrect.", 401);
    }
    const passwordHash = await hashPassword(newPassword);
    await this.db.compareAndSwap<UserRecord>(
      "system",
      "users",
      user.id,
      { userId: user.userId },
      { passwordHash, updatedAt: new Date().toISOString() },
    );
    await this.revokeSessionsForOwner(user.userId, authorization);
    return { ok: true };
  }

  async listUsers(): Promise<PublicUser[]> {
    const users = await this.db.list<UserRecord>("system", "users");
    return users.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(toPublicUser);
  }

  async createUserByAdmin(input: {
    username: string;
    password: string;
    displayName?: string;
    role?: UserRole;
  }): Promise<PublicUser> {
    const username = normalizeUsername(input.username);
    const passwordHash = await hashPassword(input.password);
    const now = new Date().toISOString();
    const record: UserRecord = {
      id: username,
      userId: `user:${randomUUID()}`,
      displayName: (input.displayName?.trim() || username).slice(0, 64),
      role: input.role ?? "user",
      status: "active",
      passwordHash,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = await this.db.insertIfAbsent<UserRecord>("system", "users", record);
    if (!inserted) throw new AppError("That username is already registered.", 409);
    return toPublicUser(inserted);
  }

  async updateUserByAdmin(
    rawUsername: string,
    patch: { status?: UserStatus; role?: UserRole; displayName?: string; password?: string },
    actorOwner: string,
  ): Promise<PublicUser> {
    const username = normalizeUsername(rawUsername);
    const user = await this.db.get<UserRecord>("system", "users", username);
    if (!user) throw new AppError("User not found.", 404);
    if (user.userId === actorOwner && patch.status === "disabled") {
      throw new AppError("You cannot disable your own account.", 409);
    }
    if (user.userId === actorOwner && patch.role === "user") {
      throw new AppError("You cannot remove your own admin role.", 409);
    }
    const update: Partial<UserRecord> = { updatedAt: new Date().toISOString() };
    if (patch.status) update.status = patch.status;
    if (patch.role) update.role = patch.role;
    if (patch.displayName?.trim()) update.displayName = patch.displayName.trim().slice(0, 64);
    if (patch.password !== undefined) update.passwordHash = await hashPassword(patch.password);
    const saved = await this.db.compareAndSwap<UserRecord>(
      "system",
      "users",
      username,
      { userId: user.userId },
      update,
    );
    if (!saved) throw new AppError("User changed; refresh and try again.", 409);
    if (patch.status === "disabled" || patch.password !== undefined) {
      await this.revokeSessionsForOwner(user.userId);
    }
    return toPublicUser(saved);
  }

  async revoke(authorization?: string) {
    if (authorization?.startsWith("Bearer "))
      await this.db.remove("system", "sessions", digest(authorization.slice(7)).toString("hex"));
  }
  sign(owner: string, path: string) {
    const expires = String(Date.now() + 15 * 60 * 1000);
    const signature = createHmac("sha256", this.signingKey)
      .update(`${owner}\n${path}\n${expires}`)
      .digest("hex");
    return `${this.config.publicUrl}${path}?owner=${encodeURIComponent(owner)}&expires=${expires}&signature=${signature}`;
  }
  verify(url: URL) {
    const owner = url.searchParams.get("owner") ?? "";
    const expires = url.searchParams.get("expires") ?? "";
    const signature = url.searchParams.get("signature") ?? "";
    if (
      !owner ||
      !/^\d+$/.test(expires) ||
      Number(expires) < Date.now() ||
      !/^\w{64}$/.test(signature)
    )
      throw new AppError("Document link expired; refresh the workspace", 401);
    const expected = createHmac("sha256", this.signingKey)
      .update(`${owner}\n${url.pathname}\n${expires}`)
      .digest("hex");
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature)))
      throw new AppError("Invalid access link", 403);
    return owner;
  }
}
export async function createAuth(db: Store, config: Config) {
  if (config.sessionSigningKey) {
    return new Auth(db, config, config.sessionSigningKey);
  }
  await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  const key = await readOrCreate(join(config.dataDir, "session-signing-key"), () =>
    randomBytes(32).toString("base64"),
  );
  return new Auth(db, config, key);
}
/** Reads a private file, or creates it without replacing another process's value. */
export async function readOrCreate(path: string, create: () => string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  let value = create();
  const temporary = `${path}.${randomBytes(16).toString("hex")}.tmp`;
  await writeFile(temporary, value, { mode: 0o600, flag: "wx" });
  try {
    // Publish only complete bytes, without replacing another process's value.
    await link(temporary, path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    value = await readFile(path, "utf8");
  } finally {
    await unlink(temporary);
  }
  return value;
}
