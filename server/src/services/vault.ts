import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { decryptSecret, encryptSecret } from '../crypto.js';

/**
 * Защищённое хранилище API-ключей LLM (п. 1.15).
 * Ключи шифруются AES-256-GCM и не попадают в базу в открытом виде:
 * в llm_models.api_key_masked хранится только маска для отображения.
 */
const vaultFile = path.join(config.storageDir, 'secrets.json');

interface VaultData {
  [modelId: string]: string;
}

function readVault(): VaultData {
  try {
    return JSON.parse(fs.readFileSync(vaultFile, 'utf8')) as VaultData;
  } catch {
    return {};
  }
}

function writeVault(data: VaultData) {
  fs.mkdirSync(path.dirname(vaultFile), { recursive: true });
  fs.writeFileSync(vaultFile, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export function setModelKey(modelId: number, apiKey: string) {
  const vault = readVault();
  vault[String(modelId)] = encryptSecret(apiKey);
  writeVault(vault);
}

export function getModelKey(modelId: number): string | null {
  const vault = readVault();
  const payload = vault[String(modelId)];
  if (!payload) return null;
  try {
    return decryptSecret(payload);
  } catch {
    return null;
  }
}

export function deleteModelKey(modelId: number) {
  const vault = readVault();
  delete vault[String(modelId)];
  writeVault(vault);
}
