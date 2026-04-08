require('dotenv').config();

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const readline = require('readline');
const { google } = require('googleapis');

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

  if (fs.existsSync(TOKEN_PATH)) {
    const token = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
    oAuth2Client.setCredentials(token);
    return oAuth2Client;
  }

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
  });

  console.log('\nAbra este link no navegador e autorize:\n');
  console.log(authUrl);
  console.log('\nCole o código aqui:\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const code = await new Promise(resolve => {
    rl.question('Código: ', answer => {
      rl.close();
      resolve(answer);
    });
  });

  const { tokens } = await oAuth2Client.getToken(code);
  oAuth2Client.setCredentials(tokens);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));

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

async function main() {
  if (!SPREADSHEET_ID) {
    throw new Error('SPREADSHEET_ID não preenchido no .env');
  }

  if (!EVOLUTION_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCE) {
    throw new Error('Preencha EVOLUTION_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE no .env');
  }

  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error('credentials.json não encontrado');
  }

  const auth = await authorize();
  const rows = await getRows(auth);

  console.log(`Total de linhas: ${rows.length}`);

  for (let i = 0; i < rows.length; i++) {
    const [nome, numero, mensagem, status] = rows[i];
    const realRow = i + 2;

    if (status !== 'PENDENTE') continue;

    if (!numero || !mensagem) {
      await updateRow(auth, realRow, 'ERRO', 'Dados incompletos');
      continue;
    }

    try {
      const textoFinal = mensagem.replace(/\{nome\}/gi, nome || '');

      console.log(`Enviando para ${numero}...`);

      await sendWhatsApp(numero, textoFinal);

      await updateRow(auth, realRow, 'ENVIADO', 'OK');

      console.log(`Enviado ✔ ${numero}`);

      await sleep(8000);
    } catch (error) {
      const erro = error.response?.data
        ? JSON.stringify(error.response.data)
        : error.message;

      await updateRow(auth, realRow, 'ERRO', erro);

      console.log(`Erro ❌ ${numero}`);
    }
  }

  console.log('Finalizado 🚀');
}

main().catch(console.error);