require('dotenv').config();

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const express = require('express');
const cors = require('cors');
const { google } = require('googleapis');

const app = express();
app.use(cors());
app.use(express.json());

const TOKEN_PATH = path.join(__dirname, 'token.json');
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const SHEET_NAME = 'Página1';

const EVOLUTION_URL = process.env.EVOLUTION_URL;
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY;
const EVOLUTION_INSTANCE = process.env.EVOLUTION_INSTANCE;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function authorize() {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed;

  const oAuth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uris[0]
  );

  const token = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
  oAuth2Client.setCredentials(token);

  return oAuth2Client;
}

async function getRows(auth) {
  const sheets = google.sheets({ version: 'v4', auth });

  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_NAME}!A2:E`,
  });

  return response.data.values || [];
}

async function updateRow(auth, rowNumber, status, retorno) {
  const sheets = google.sheets({ version: 'v4', auth });

  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_NAME}!D${rowNumber}:E${rowNumber}`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [[status, retorno]],
    },
  });
}

async function updateMessage(auth, rowNumber, mensagem) {
  const sheets = google.sheets({ version: 'v4', auth });

  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_NAME}!C${rowNumber}`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [[mensagem]],
    },
  });
}

async function sendWhatsApp(number, text) {
  const url = `${EVOLUTION_URL}/message/sendText/${EVOLUTION_INSTANCE}`;

  const response = await axios.post(
    url,
    {
      number,
      text,
      delay: 0,
    },
    {
      headers: {
        'Content-Type': 'application/json',
        apikey: EVOLUTION_API_KEY,
      },
    }
  );

  return response.data;
}

app.get('/api/status', async (req, res) => {
  try {
    res.json({
      ok: true,
      backend: 'online',
      evolutionUrl: EVOLUTION_URL,
      instance: EVOLUTION_INSTANCE,
      spreadsheetId: SPREADSHEET_ID,
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.get('/api/contacts', async (req, res) => {
  try {
    const auth = await authorize();
    const rows = await getRows(auth);

    const contacts = rows.map((row, i) => ({
      rowNumber: i + 2,
      nome: row[0] || '',
      numero: row[1] || '',
      mensagem: row[2] || '',
      status: row[3] || '',
      retorno: row[4] || '',
    }));

    res.json({ ok: true, contacts });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.post('/api/campaign/start', async (req, res) => {
  try {
    const {
      messageMode,
      globalMessage,
      onlyPending = true,
      delayMs = 8000
    } = req.body;

    const auth = await authorize();
    const rows = await getRows(auth);

    const results = [];

    for (let i = 0; i < rows.length; i++) {
      const [nome, numero, mensagem, status] = rows[i];
      const realRow = i + 2;

      if (onlyPending && status !== 'PENDENTE') continue;
      if (!numero) continue;

      let finalMessage = '';

      if (messageMode === 'global') {
        if (!globalMessage) continue;
        finalMessage = globalMessage.replace(/\{nome\}/gi, nome || '');
        await updateMessage(auth, realRow, finalMessage);
      } else {
        if (!mensagem) continue;
        finalMessage = mensagem.replace(/\{nome\}/gi, nome || '');
      }

      try {
        await updateRow(auth, realRow, 'PROCESSANDO', 'Enviando...');

        await sendWhatsApp(numero, finalMessage);

        await updateRow(auth, realRow, 'ENVIADO', 'OK');

        results.push({
          rowNumber: realRow,
          numero,
          status: 'ENVIADO'
        });

        await sleep(delayMs);
      } catch (error) {
        const errorMsg = error.response?.data
          ? JSON.stringify(error.response.data)
          : error.message;

        await updateRow(auth, realRow, 'ERRO', errorMsg);

        results.push({
          rowNumber: realRow,
          numero,
          status: 'ERRO',
          error: errorMsg
        });
      }
    }

    res.json({
      ok: true,
      message: 'Campanha processada',
      results
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`API rodando na porta ${PORT}`);
});