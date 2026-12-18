import { DBSchema, IDBPDatabase, openDB } from 'idb';
import { HealingRecord } from '../types/healingRecord';
import { normalizeHealingRecord } from '../utils/recordFactory';

export interface StoredAttachment {
  id: string;
  recordId: string;
  name: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  data: ArrayBuffer;
}

export interface WhatsAppContact {
  id: string;
  name: string;
  countryCode: string;
  phoneNumber: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

interface AcphDbSchema extends DBSchema {
  records: {
    key: string;
    value: HealingRecord;
    indexes: {
      'by-updatedAt': string;
      'by-status': string;
    };
  };
  attachments: {
    key: string;
    value: StoredAttachment;
    indexes: {
      'by-recordId': string;
    };
  };
  whatsappContacts: {
    key: string;
    value: WhatsAppContact;
    indexes: { 'by-name': string };
  };
}

const DB_NAME = 'acph-healing-data-db';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<AcphDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<AcphDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<AcphDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('records')) {
          const recordStore = db.createObjectStore('records', { keyPath: 'id' });
          recordStore.createIndex('by-updatedAt', 'updatedAt');
          recordStore.createIndex('by-status', 'status');
        }
        if (!db.objectStoreNames.contains('attachments')) {
          const attachmentStore = db.createObjectStore('attachments', { keyPath: 'id' });
          attachmentStore.createIndex('by-recordId', 'recordId');
        }
        if (!db.objectStoreNames.contains('whatsappContacts')) {
          const contactStore = db.createObjectStore('whatsappContacts', { keyPath: 'id' });
          contactStore.createIndex('by-name', 'name');
        }
      },
    });
  }
  return dbPromise;
}

export async function listWhatsAppContacts(): Promise<WhatsAppContact[]> {
  const db = await getDb();
  return (await db.getAll('whatsappContacts')).sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveWhatsAppContact(contact: WhatsAppContact): Promise<void> {
  const db = await getDb();
  await db.put('whatsappContacts', contact);
}

export async function deleteWhatsAppContact(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('whatsappContacts', id);
}

export async function importWhatsAppContacts(contacts: WhatsAppContact[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('whatsappContacts', 'readwrite');
  for (const contact of contacts) await tx.store.put(contact);
  await tx.done;
}

export async function listRecords(): Promise<HealingRecord[]> {
  const db = await getDb();
  const records = await db.getAll('records');
  return records
    .map(normalizeHealingRecord)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getRecord(id: string): Promise<HealingRecord | undefined> {
  const db = await getDb();
  const record = await db.get('records', id);
  return record ? normalizeHealingRecord(record) : undefined;
}

export async function saveRecord(record: HealingRecord): Promise<HealingRecord> {
  const db = await getDb();
  const updated: HealingRecord = {
    ...record,
    updatedAt: new Date().toISOString(),
  };
  await db.put('records', updated);
  return updated;
}

export async function deleteRecord(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['records', 'attachments'], 'readwrite');
  await tx.objectStore('records').delete(id);
  const attachIndex = tx.objectStore('attachments').index('by-recordId');
  const keys = await attachIndex.getAllKeys(id);
  for (const key of keys) {
    await tx.objectStore('attachments').delete(key);
  }
  await tx.done;
}

export async function saveAttachmentFile(
  recordId: string,
  file: File,
  id: string
): Promise<StoredAttachment> {
  const db = await getDb();
  const data = await file.arrayBuffer();
  const item: StoredAttachment = {
    id,
    recordId,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    uploadedAt: new Date().toISOString(),
    data,
  };
  await db.put('attachments', item);
  return item;
}

export async function getAttachmentFile(id: string): Promise<StoredAttachment | undefined> {
  const db = await getDb();
  return db.get('attachments', id);
}

export async function getAttachmentsForRecord(recordId: string): Promise<StoredAttachment[]> {
  const db = await getDb();
  return db.getAllFromIndex('attachments', 'by-recordId', recordId);
}

export async function deleteAttachmentFile(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('attachments', id);
}

