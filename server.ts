import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';

interface GalleryItem {
  id: string;
  label: string;
  caption: string;
  imageUrl: string;
  isUltrasound: boolean;
}

interface InvitePayload {
  tituloConvite: string;
  nomesCurtos: string;
  subtituloAbertura: string;
  fraseTopo: string;
  dataEventoISO: string;
  dataTexto: string;
  horarioTexto: string;
  localNome: string;
  cidade?: string;
  bairro?: string;
  rua?: string;
  numero?: string;
  enderecoCompleto: string;
  linkMapa: string;
  frasePresente: string;
  chavePix: string;
  whatsappPais: string;
  suaMarca: string;
  whatsappVendas: string;
  mensagemVendas: string;
  fotoCasalUrl: string;
  galeriaFotos: GalleryItem[];
}

interface StoredInvite extends InvitePayload {
  id: string;
  pixLocked: boolean;
  createdAt: string;
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'invites.json');
const IS_PROD = process.env.NODE_ENV === 'production';

async function readInvitesStore(): Promise<Record<string, StoredInvite>> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredInvite>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeInvitesStore(store: Record<string, StoredInvite>): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempFile = `${DATA_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tempFile, DATA_FILE);
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeUrlOrData(value: unknown, maxLen = 2_500_000): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed.slice(0, maxLen);
  }
  return '';
}

function sanitizeInviteBody(body: unknown): InvitePayload {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const rawGallery = Array.isArray(input.galeriaFotos) ? input.galeriaFotos : [];

  const galeriaFotos: GalleryItem[] = rawGallery.slice(0, 6).map((item, idx) => {
    const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      id: sanitizeText(row.id, 40) || `foto-${idx + 1}`,
      label: sanitizeText(row.label, 60) || `Momento ${idx + 1}`,
      caption: sanitizeText(row.caption, 140),
      imageUrl: sanitizeUrlOrData(row.imageUrl),
      isUltrasound: Boolean(row.isUltrasound),
    };
  });

  const chavePix = sanitizeText(input.chavePix, 160);

  return {
    tituloConvite: sanitizeText(input.tituloConvite, 120) || 'Chá Revelação',
    nomesCurtos: sanitizeText(input.nomesCurtos, 80) || 'Mamãe & Papai',
    subtituloAbertura:
      sanitizeText(input.subtituloAbertura, 180) ||
      'Venha descobrir esse grande segredo com a gente!',
    fraseTopo:
      sanitizeText(input.fraseTopo, 220) ||
      'Prepare o coração e a torcida! Vamos celebrar juntos a chegada do nosso maior amor.',
    dataEventoISO: sanitizeText(input.dataEventoISO, 40),
    dataTexto: sanitizeText(input.dataTexto, 80),
    horarioTexto: sanitizeText(input.horarioTexto, 40),
    localNome: sanitizeText(input.localNome, 100),
    cidade: sanitizeText(input.cidade, 80),
    bairro: sanitizeText(input.bairro, 80),
    rua: sanitizeText(input.rua, 120),
    numero: sanitizeText(input.numero, 20),
    enderecoCompleto: sanitizeText(input.enderecoCompleto, 220),
    linkMapa: sanitizeUrlOrData(input.linkMapa, 500),
    frasePresente:
      sanitizeText(input.frasePresente, 220) ||
      'Sua presença é o nosso maior presente! Caso queira nos presentear, a escolha do presente é totalmente livre.',
    chavePix,
    whatsappPais: sanitizeText(input.whatsappPais, 25).replace(/\D/g, ''),
    suaMarca: sanitizeText(input.suaMarca, 80),
    whatsappVendas: sanitizeText(input.whatsappVendas, 25).replace(/\D/g, ''),
    mensagemVendas: sanitizeText(input.mensagemVendas, 260),
    fotoCasalUrl: sanitizeUrlOrData(input.fotoCasalUrl),
    galeriaFotos,
  };
}

const ADMIN_USER = process.env.ADMIN_USER || 'theo';
const ADMIN_PASS = process.env.ADMIN_PASS || '08536608';
const adminSessions = new Set<string>();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Autenticação do Administrador
  app.post('/api/admin/login', (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const login = sanitizeText(body.login, 60);
    const password = sanitizeText(body.password, 60);

    if (safeEqual(login, ADMIN_USER) && safeEqual(password, ADMIN_PASS)) {
      const token = crypto.randomBytes(24).toString('hex');
      adminSessions.add(token);
      res.json({ ok: true, token });
      return;
    }

    res.status(401).json({ error: 'Login ou senha incorretos.' });
  });

  // Criar convite finalizado (gera link exclusivo imutável para convidados)
  app.post('/api/invites', async (req: Request, res: Response) => {
    try {
      const payload = sanitizeInviteBody(req.body);
      const id = crypto.randomBytes(4).toString('hex');
      const store = await readInvitesStore();

      const record: StoredInvite = {
        ...payload,
        id,
        pixLocked: payload.chavePix.length > 0,
        createdAt: new Date().toISOString(),
      };

      store[id] = record;
      await writeInvitesStore(store);

      res.status(201).json({ id, invite: record });
    } catch {
      res.status(500).json({ error: 'Não foi possível salvar o convite.' });
    }
  });

  // Atualizar convite existente (somente Admin autenticado)
  app.patch('/api/invites/:id', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !adminSessions.has(token)) {
      res.status(401).json({ error: 'Acesso não autorizado.' });
      return;
    }

    const id = sanitizeText(req.params.id, 32).replace(/[^a-zA-Z0-9_-]/g, '');
    const store = await readInvitesStore();
    const existing = store[id];
    if (!existing) {
      res.status(404).json({ error: 'Convite não encontrado.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = sanitizeInviteBody({ ...existing, ...body });
    store[id] = {
      ...updated,
      id: existing.id,
      pixLocked: existing.pixLocked || updated.chavePix.length > 0,
      createdAt: existing.createdAt,
    };
    await writeInvitesStore(store);
    res.json({ invite: store[id] });
  });

  // Buscar convite pelo ID (usado por todos os convidados sem limite)
  app.get('/api/invites/:id', async (req: Request, res: Response) => {
    const id = sanitizeText(req.params.id, 32).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }

    const store = await readInvitesStore();
    const record = store[id];
    if (!record) {
      res.status(404).json({ error: 'Convite não encontrado.' });
      return;
    }

    res.json({ invite: record });
  });

  // Salvar APENAS a chave Pix pelos pais (uma única vez; depois fecha para convidados)
  app.patch('/api/invites/:id/pix', async (req: Request, res: Response) => {
    const id = sanitizeText(req.params.id, 32).replace(/[^a-zA-Z0-9_-]/g, '');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const chavePix = sanitizeText(body.chavePix, 160);

    if (!id) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    if (!chavePix) {
      res.status(400).json({ error: 'Digite uma chave Pix válida.' });
      return;
    }

    const store = await readInvitesStore();
    const record = store[id];
    if (!record) {
      res.status(404).json({ error: 'Convite não encontrado.' });
      return;
    }

    if (record.pixLocked && record.chavePix) {
      res.status(409).json({ error: 'A chave Pix já foi salva anteriormente.' });
      return;
    }

    record.chavePix = chavePix;
    record.pixLocked = true;
    store[id] = record;
    await writeInvitesStore(store);

    res.json({ chavePix: record.chavePix, pixLocked: true });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
