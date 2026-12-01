import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, MessageCircle, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { HealingRecord } from '../types/healingRecord';
import {
  deleteWhatsAppContact,
  importWhatsAppContacts,
  listWhatsAppContacts,
  saveWhatsAppContact,
  WhatsAppContact,
} from '../db/storage';
import { downloadBlob } from '../utils/download';

type DocumentFormat = 'pdf' | 'docx';
type Recipient = { key: string; name: string; phone: string; normalizedPhone: string; kind: 'patient' | 'contact'; note?: string };

interface Props {
  record: HealingRecord;
  onClose: () => void;
  generateFile: (format: DocumentFormat) => Promise<File>;
}

const digitsOnly = (value: string) => value.replace(/\D/g, '').replace(/^00/, '');
const validPhone = (value: string) => /^\d{8,15}$/.test(value);
const emptyContact = (): WhatsAppContact => ({
  id: '', name: '', countryCode: '', phoneNumber: '', description: '', createdAt: '', updatedAt: '',
});

export const WhatsAppShareDialog: React.FC<Props> = ({ record, onClose, generateFile }) => {
  const [contacts, setContacts] = useState<WhatsAppContact[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [format, setFormat] = useState<DocumentFormat>('pdf');
  const [search, setSearch] = useState('');
  const [contactDraft, setContactDraft] = useState<WhatsAppContact | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [sharedRecipientKeys, setSharedRecipientKeys] = useState<string[]>([]);
  const [chatLink, setChatLink] = useState<{ name: string; url: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recordId = record.id;
  const patientName = record.patientSection.patientName.trim() || 'Current patient';
  const rawPatientPhone = record.patientSection.contactWhatsapp.trim();
  const patientNumber = digitsOnly(rawPatientPhone);

  useEffect(() => {
    let active = true;
    void listWhatsAppContacts().then((items) => { if (active) setContacts(items); }).catch(() => {
      if (active) setError('Could not load saved WhatsApp contacts from local storage.');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setSelected(rawPatientPhone ? ['patient'] : []);
    setReviewing(false);
    setSharedRecipientKeys([]);
    setChatLink(null);
    setContactDraft(null);
    setError('');
    setNotice('');
  }, [recordId, rawPatientPhone]);

  const contactRecipients = useMemo(() => {
    const seenNumbers = new Set<string>();
    return contacts.map((contact) => {
    const country = digitsOnly(contact.countryCode);
    const local = digitsOnly(contact.phoneNumber);
    const number = `${country}${local}`;
    const duplicateOf = number && seenNumbers.has(number) ? 'Another saved contact already uses this number.' : undefined;
    if (number) seenNumbers.add(number);
    return {
      key: `contact:${contact.id}`,
      name: contact.name,
      phone: `${contact.countryCode} ${contact.phoneNumber}`.trim(),
      normalizedPhone: number,
      kind: 'contact' as const,
      description: contact.description,
      duplicateOf,
    };
    });
  }, [contacts]);

  const duplicatePatientContacts = contactRecipients.filter((recipient) =>
    patientNumber && recipient.normalizedPhone === patientNumber,
  );
  const visibleContactRecipients = contactRecipients;
  const recipients: Recipient[] = [
    ...(rawPatientPhone ? [{ key: 'patient', name: patientName, phone: rawPatientPhone, normalizedPhone: patientNumber, kind: 'patient' as const,
      note: duplicatePatientContacts.length ? `Also saved as ${duplicatePatientContacts.map((item) => item.name).join(', ')}` : undefined }] : []),
    ...visibleContactRecipients.map(({ description, duplicateOf, ...recipient }) => ({ ...recipient, note: [description, duplicateOf].filter(Boolean).join(' · ') || undefined })),
  ];
  const searchedContacts = visibleContactRecipients.filter((contact) =>
    `${contact.name} ${contact.description ?? ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const selectedRecipients = recipients.filter((recipient) => selected.includes(recipient.key));
  const invalidSelected = selectedRecipients.filter((recipient) => !validPhone(recipient.normalizedPhone));

  const refreshContacts = async () => setContacts(await listWhatsAppContacts());
  const toggleRecipient = (key: string) => setSelected((current) =>
    current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
  );

  const saveContact = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!contactDraft) return;
    const name = contactDraft.name.trim();
    const cc = contactDraft.countryCode.trim();
    const number = contactDraft.phoneNumber.trim();
    if (!name || !cc || !number) { setError('Enter the contact name, country code, and WhatsApp number.'); return; }
    const fullNumber = `${digitsOnly(cc)}${digitsOnly(number)}`;
    if (!validPhone(fullNumber)) { setError('Enter a valid international WhatsApp number (8 to 15 digits total).'); return; }
    const now = new Date().toISOString();
    const saved: WhatsAppContact = {
      ...contactDraft,
      id: contactDraft.id || `wa_${crypto.randomUUID()}`,
      name,
      countryCode: cc.startsWith('+') ? cc : `+${digitsOnly(cc)}`,
      phoneNumber: number,
      description: contactDraft.description.trim(),
      createdAt: contactDraft.createdAt || now,
      updatedAt: now,
    };
    try {
      await saveWhatsAppContact(saved);
      await refreshContacts();
      setContactDraft(null);
      setError('');
      setNotice(`${saved.name} saved on this device.`);
    } catch {
      setError('Could not save this contact to local storage.');
    }
  };

  const removeContact = async (contact: WhatsAppContact) => {
    if (!window.confirm(`Delete permanent contact ${contact.name}?`)) return;
    await deleteWhatsAppContact(contact.id);
    await refreshContacts();
    setSelected((current) => current.filter((key) => key !== `contact:${contact.id}`));
  };

  const backupContacts = () => {
    const backup = { version: 1, exportedAt: new Date().toISOString(), contacts };
    downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), 'acph-whatsapp-contacts-backup.json');
  };

  const restoreContacts = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const raw = Array.isArray(parsed) ? parsed : (parsed as { contacts?: unknown })?.contacts;
      if (!Array.isArray(raw) || raw.some((item) => !item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.countryCode !== 'string' || typeof item.phoneNumber !== 'string')) {
        throw new Error('This file is not a valid ACPH contact backup.');
      }
      const now = new Date().toISOString();
      const valid = raw.map((item) => ({
        id: item.id || `wa_${crypto.randomUUID()}`,
        name: item.name,
        countryCode: item.countryCode,
        phoneNumber: item.phoneNumber,
        description: typeof item.description === 'string' ? item.description : '',
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
        updatedAt: now,
      } satisfies WhatsAppContact));
      if (valid.some((item) => !item.name.trim() || !validPhone(`${digitsOnly(item.countryCode)}${digitsOnly(item.phoneNumber)}`))) {
        throw new Error('The backup contains a contact with a missing name or invalid international WhatsApp number.');
      }
      if (!window.confirm(`Merge ${valid.length} contacts from this backup into the contacts saved on this device?`)) return;
      await importWhatsAppContacts(valid);
      await refreshContacts();
      setNotice(`${valid.length} contacts restored. Existing contacts with the same ID were updated.`);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not restore that contact backup.');
    }
  };

  const makeFile = async () => generateFile(format);
  const getWhatsAppUrl = (phone: string) => {
    const message = encodeURIComponent('Please find the attached ACPH Healing Data Sheet.');
    const userAgent = navigator.userAgent;
    // Keep Windows in the browser based WhatsApp Web experience. Android's wa.me
    // universal link hands off to the installed WhatsApp app when available.
    if (/Windows/i.test(userAgent)) return `https://web.whatsapp.com/send?phone=${phone}&text=${message}`;
    return `https://wa.me/${phone}?text=${message}`;
  };

  const shareToChat = async (recipient: Recipient, prebuiltFile?: File) => {
    if (!validPhone(recipient.normalizedPhone)) { setError(`The number for ${recipient.name} must include its country code.`); return; }
    if (sharedRecipientKeys.includes(recipient.key)) return;
    if (!navigator.onLine) { setError('WhatsApp sharing needs an internet connection. Your locally generated document has not been sent.'); return; }
    if (!window.confirm(`Download the ${format.toUpperCase()} and open a WhatsApp chat with ${recipient.name} (${recipient.phone})? You will attach the downloaded file and press Send in WhatsApp.`)) return;
    const chat = window.open('about:blank', '_blank');
    setBusy(true); setError(''); setNotice('');
    try {
      const file = prebuiltFile ?? await makeFile();
      downloadBlob(file, file.name);
      const url = getWhatsAppUrl(recipient.normalizedPhone);
      if (chat) { chat.opener = null; chat.location.href = url; }
      setChatLink({ name: recipient.name, url });
      if (chat) setSharedRecipientKeys((current) => [...new Set([...current, recipient.key])]);
      setNotice(chat
        ? `Downloaded ${file.name} and opened ${recipient.name}'s WhatsApp chat. Attach the downloaded file and press Send; it has not been sent automatically.`
        : `Downloaded ${file.name}. The browser blocked the WhatsApp window; use the link below to open ${recipient.name}'s chat, attach the file, and press Send.`);
    } catch (reason) {
      chat?.close();
      setError(reason instanceof Error ? reason.message : 'Could not prepare the document.');
    } finally { setBusy(false); }
  };

  const handleShare = async () => {
    if (selectedRecipients.length === 0) { setError('Select at least one recipient.'); return; }
    if (invalidSelected.length) { setError('Fix the selected phone number(s) to include a valid country code before sharing.'); return; }
    setReviewing(true);
    setError('');
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="wa-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-2xl">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div className="flex items-center gap-2"><MessageCircle className="h-5 w-5 text-emerald-600" /><h2 id="wa-title" className="font-bold text-slate-900">WHATSAPP DOCUMENT SHARING</h2></div>
          <button type="button" onClick={onClose} aria-label="Close WhatsApp sharing" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>

        <div className="space-y-5 p-5">
          {!reviewing ? <>
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-800">1. Current patient</h3>
              {rawPatientPhone ? <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                <input type="checkbox" checked={selected.includes('patient')} onChange={() => toggleRecipient('patient')} className="mt-1" />
                <span className="min-w-0 flex-1"><span className="block font-medium text-slate-900">{patientName}</span><span className="block text-sm text-slate-600">{rawPatientPhone}</span>{duplicatePatientContacts.length > 0 && <span className="block text-xs text-slate-500">{recipients.find((item) => item.key === 'patient')?.note}; retained as a patient number, not copied into contacts.</span>}{!validPhone(patientNumber) && <span className="block text-xs text-amber-700">Enter the country code in this patient's Contact / WhatsApp field before sharing.</span>}</span>
              </label> : <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">No patient recipient: this record has no Contact / WhatsApp number.</p>}
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-slate-800">2. Permanent contacts</h3><button type="button" onClick={() => { setContactDraft(emptyContact()); setError(''); }} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700"><Plus className="h-3.5 w-3.5" />Add Contact</button></div>
              <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search saved contacts by name or description" className="w-full rounded-md border border-slate-300 py-2 pl-8 pr-3 text-sm" /></div>
              <div className="max-h-44 space-y-2 overflow-y-auto">
                {searchedContacts.length === 0 ? <p className="py-3 text-center text-sm text-slate-500">{contacts.length ? 'No contacts match your search.' : 'No permanent contacts saved yet.'}</p> : searchedContacts.map((recipient) => {
                  const contact = contacts.find((item) => `contact:${item.id}` === recipient.key)!;
                  return <div key={recipient.key} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                    <input type="checkbox" checked={selected.includes(recipient.key)} disabled={Boolean(recipient.duplicateOf) || recipient.normalizedPhone === patientNumber} onChange={() => toggleRecipient(recipient.key)} className="mt-1" />
                    <span className="min-w-0 flex-1"><span className="block font-medium text-slate-900">{recipient.name}</span><span className="block text-sm text-slate-600">{recipient.phone}</span>{(recipient.description || recipient.duplicateOf || recipient.normalizedPhone === patientNumber) && <span className="block text-xs text-slate-500">{[recipient.description, recipient.duplicateOf, recipient.normalizedPhone === patientNumber ? 'Same number as current patient; select the patient entry above.' : undefined].filter(Boolean).join(' · ')}</span>}</span>
                    <button type="button" aria-label={`Edit ${contact.name}`} title="Edit contact" onClick={() => { setContactDraft(contact); setError(''); }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                    <button type="button" aria-label={`Delete ${contact.name}`} title="Delete contact" onClick={() => void removeContact(contact)} className="rounded p-1.5 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                  </div>;
                })}
              </div>
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                <button type="button" onClick={backupContacts} disabled={!contacts.length} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 disabled:opacity-40"><Download className="h-3.5 w-3.5" />Backup contacts</button>
                <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700"><Upload className="h-3.5 w-3.5" />Restore backup</button>
                <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={(e) => void restoreContacts(e)} className="hidden" />
              </div>
            </section>

            {contactDraft && <form onSubmit={(e) => void saveContact(e)} className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4">
              <h3 className="text-sm font-semibold text-slate-900">{contactDraft.id ? 'Edit permanent contact' : 'Add permanent contact'}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700">Contact name<input autoFocus value={contactDraft.name} onChange={(e) => setContactDraft({ ...contactDraft, name: e.target.value })} className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm" required /></label>
                <label className="text-xs font-medium text-slate-700">Optional description<input value={contactDraft.description} onChange={(e) => setContactDraft({ ...contactDraft, description: e.target.value })} className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm" /></label>
                <label className="text-xs font-medium text-slate-700">Country code<input value={contactDraft.countryCode} onChange={(e) => setContactDraft({ ...contactDraft, countryCode: e.target.value })} placeholder="+91" className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm" required /></label>
                <label className="text-xs font-medium text-slate-700">WhatsApp number<input value={contactDraft.phoneNumber} onChange={(e) => setContactDraft({ ...contactDraft, phoneNumber: e.target.value })} placeholder="9876543210" className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-sm" required /></label>
              </div>
              <div className="flex justify-end gap-2"><button type="button" onClick={() => setContactDraft(null)} className="rounded border border-slate-300 px-3 py-1.5 text-xs">Cancel</button><button type="submit" className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Save contact</button></div>
            </form>}

            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-800">3. Document format</h3>
              <div className="flex gap-4 rounded-lg border border-slate-200 p-3 text-sm">
                {(['pdf', 'docx'] as const).map((item) => <label key={item} className="flex items-center gap-2"><input type="radio" name="whatsapp-format" checked={format === item} onChange={() => setFormat(item)} />Completed ACPH {item.toUpperCase()}</label>)}
              </div>
            </section>
            <p className="rounded bg-slate-50 p-3 text-xs leading-5 text-slate-600">Numbers and permanent contacts stay in this browser's local database and are used only to identify recipients for completed ACPH PDF/DOCX sharing. Nothing is sent until you continue and confirm.</p>
            <div className="flex items-center justify-between border-t border-slate-200 pt-4"><span className="text-sm font-medium text-slate-700">{selectedRecipients.length} recipient{selectedRecipients.length === 1 ? '' : 's'} selected</span><div className="flex gap-2"><button type="button" onClick={onClose} className="rounded border border-slate-300 px-4 py-2 text-sm">Cancel</button><button type="button" onClick={() => void handleShare()} disabled={busy || selectedRecipients.length === 0 || invalidSelected.length > 0 || Boolean(contactDraft)} className="rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Review recipients</button></div></div>
          </> : <>
            <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recipient confirmation</p><h3 className="mt-1 text-lg font-bold text-slate-900">{format.toUpperCase()} for {patientName}</h3><p className="mt-1 text-sm text-slate-600">The completed document is generated from this patient record.</p></div>
            <ul className="space-y-2">{selectedRecipients.map((recipient) => <li key={recipient.key} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"><span><strong className="block text-sm text-slate-900">{recipient.name}</strong><span className="text-sm text-slate-600">{recipient.phone}</span></span><span className="text-xs text-slate-500">{recipient.kind === 'patient' ? 'Current patient' : 'Saved contact'}</span></li>)}</ul>
            <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">WhatsApp will not receive a file automatically from the direct-chat option. The file downloads to this device; attach it in WhatsApp and press Send.</p>
            {selectedRecipients.length === 1 && <button type="button" disabled={busy || sharedRecipientKeys.includes(selectedRecipients[0].key)} onClick={() => void shareToChat(selectedRecipients[0])} className="w-full rounded-md bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Preparing document…' : sharedRecipientKeys.includes(selectedRecipients[0].key) ? 'WhatsApp chat opened' : 'Download file and open WhatsApp'}</button>}
            {selectedRecipients.length > 1 && <div className="space-y-2"><p className="text-sm font-semibold text-slate-800">Open each recipient's chat separately</p>{selectedRecipients.map((recipient) => <button key={recipient.key} type="button" disabled={busy || sharedRecipientKeys.includes(recipient.key)} onClick={() => void shareToChat(recipient)} className="flex w-full items-center justify-between rounded-md border border-emerald-200 px-3 py-2.5 text-left text-sm text-emerald-900 disabled:opacity-50"><span>{sharedRecipientKeys.includes(recipient.key) ? `Opened for ${recipient.name}` : `Confirm and open chat with ${recipient.name}`}</span><MessageCircle className="h-4 w-4" /></button>)}</div>}
            {selectedRecipients.length === 1 && <p className="text-xs text-slate-600">Windows opens WhatsApp Web in your browser. Android opens the WhatsApp app when installed. The document downloads first; attach it in the chat and press Send.</p>}
            {chatLink && <a href={chatLink.url} target="_blank" rel="noreferrer" className="block text-sm font-medium text-emerald-800 underline">Open {chatLink.name}'s WhatsApp chat</a>}
            <div className="flex justify-between border-t border-slate-200 pt-4"><button type="button" onClick={() => { setReviewing(false); setSharedRecipientKeys([]); setNotice(''); setChatLink(null); }} className="rounded border border-slate-300 px-4 py-2 text-sm">Back to recipients</button><button type="button" onClick={onClose} className="rounded bg-slate-800 px-4 py-2 text-sm font-semibold text-white">Done</button></div>
          </>}
          {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p>}
        </div>
      </section>
    </div>
  );
};
