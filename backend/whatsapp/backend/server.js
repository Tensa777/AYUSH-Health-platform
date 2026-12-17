try { require('dotenv').config(); } catch (e) {}
process.env.SERVICE_NAME = 'whatsapp';

const path = require('path');
const fs = require('fs');
const express = require('express');
const pino = require('pino');
const qrcode = require('qrcode-terminal');

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
} = require('@whiskeysockets/baileys');

const {
  createService,
  finish,
  listen,
  authenticate,
  requireRole,
} = require('../../libs/common/http');

const app = createService('whatsapp');

const AUTH_DIR = path.resolve(
  process.env.WHATSAPP_AUTH_DIR || path.join(__dirname, '..', 'auth')
);

fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(AUTH_DIR, 0o700);

let socket = null;
let reconnectTimer = null;
let reconnecting = false;
let stopped = false;

async function connectWhatsApp() {
  if (stopped || reconnecting) return;
  reconnecting = true;

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    const sock = makeWASocket({
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
    });

    socket = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        console.log('\n[WhatsApp] Scan this QR code using WhatsApp > Linked devices:\n');
        qrcode.generate(qr, { small: true });
      }

      if (connection === 'open') {
        console.log('[WhatsApp] Connected successfully.');
      }

      if (connection === 'close') {
        socket = null;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        if (loggedOut) {
          console.error('[WhatsApp] Session logged out. Remove the old session and relink only when instructed.');
          reconnecting = false;
          return;
        }

        console.log('[WhatsApp] Disconnected (statusCode=' + statusCode + '). Reconnecting in 5 seconds...');
        reconnecting = false;
        if (!stopped && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connectWhatsApp().catch(err =>
              console.error('[WhatsApp] Reconnection failed:', err.message)
            );
          }, 5000);
        }
      }
    });

    reconnecting = false;
  } catch (err) {
    reconnecting = false;
    console.error('[WhatsApp] Startup failed:', err.message);

    if (!stopped && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectWhatsApp().catch(e =>
          console.error('[WhatsApp] Reconnection failed:', e.message)
        );
      }, 10000);
    }
  }
}

// Public contact link for pre-login patient support.
app.get('/contact', (req, res) => {
  const number = String(process.env.WHATSAPP_CONTACT_NUMBER || '').replace(/\D/g, '');

  if (!number || number.length < 8 || number.length > 15) {
    return res.status(503).json({
      message: 'WhatsApp contact is not configured yet.',
    });
  }

  return res.json({
    url: `https://wa.me/${number}`,
  });
});

finish(app, 'whatsapp');
listen(app, 'whatsapp');

connectWhatsApp().catch(err =>
  console.error('[WhatsApp] Initial connection failed:', err.message)
);

function shutdown() {
  stopped = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try { socket?.end(undefined); } catch (_) {}
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
