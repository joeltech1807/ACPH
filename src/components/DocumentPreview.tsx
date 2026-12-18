import React from 'react';
import { ArrowLeft, Download, Edit3, FileText, Printer } from 'lucide-react';
import { FeedbackSheet, HealingRecord } from '../types/healingRecord';
import { formatFileSize } from '../utils/recordFactory';

interface DocumentPreviewProps {
  record: HealingRecord;
  onBack: () => void;
  onEdit: () => void;
  onExportPdf: () => void;
  onExportDocx: () => void;
  isExporting: boolean;
}

const choiceMark = (selected: boolean) => selected ? '☑' : '☐';

const FeedbackPagePreview: React.FC<{
  sheet: FeedbackSheet;
  symptomNames: readonly [string, string, string, string];
  footerText: string;
  continuationLabel?: string;
}> = ({ sheet, symptomNames, footerText, continuationLabel }) => {
  const rowCount = Math.max(10, sheet.entries.length);
  return (
    <div className="print-page mx-auto w-full max-w-[820px] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm">
      <div className="flex items-start justify-between gap-4 mb-4">
        <p className="text-[11px] italic text-slate-600 max-w-[140px]">
          Use more sheets if necessary for taking more feedback
        </p>
        <div className="text-center">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">
            FEEDBACK FROM PATIENTS
          </h2>
          {continuationLabel && (
            <p className="text-[11px] font-semibold text-slate-600">{continuationLabel}</p>
          )}
          <p className="text-xs text-slate-800">
            Improvement measurement from the start on a scale of 0-10
          </p>
          <p className="text-[11px] italic text-slate-600">
            0 means no-discomfort, 10 being quite severe
          </p>
        </div>
        <div className="border border-slate-700 px-3 py-1.5 min-w-[84px] text-center">
          <div className="text-[9px] font-bold uppercase text-slate-700">SHEET NO.</div>
          <div className="text-sm font-semibold text-slate-900 min-h-[20px]">
            {sheet.sheetNo || ' '}
          </div>
        </div>
      </div>

      <table className="w-full border-collapse text-[11px] mb-5">
        <thead>
          <tr className="bg-slate-50">
            <th className="border border-slate-700 px-2 py-1.5 text-left font-bold w-20">
              HEALING NO.
            </th>
            <th className="border border-slate-700 px-2 py-1.5 text-left font-bold w-24">
              HEALING DATE
            </th>
            {symptomNames.map((name, i) => (
              <th key={i} className="border border-slate-700 px-2 py-1 text-center">
                <div className="font-bold text-slate-900">{name || `SYMPTOM ${i + 1}`}</div>
                <div className="text-[9px] font-normal text-slate-600">SCALE (0-10)</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rowCount }).map((_, idx) => {
            const entry = sheet.entries[idx];
            return (
              <tr key={idx}>
                <td className="border border-slate-700 px-2 py-1.5 text-center align-middle">
                  {entry?.healingNo || '\u00A0'}
                </td>
                <td className="border border-slate-700 px-2 py-1.5 text-center align-middle">
                  {entry?.healingDate || '\u00A0'}
                </td>
                {[0, 1, 2, 3].map((c) => (
                  <td key={c} className="border border-slate-700 px-2 py-1.5 text-center align-middle">
                    {entry?.scales[c] || '\u00A0'}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="text-xs font-semibold text-center text-slate-800 mb-3">
        Qualitative Feedback from patients on important and relevant changes in condition to be
        recorded
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
        <div className="sm:col-span-5 space-y-4">
          {[0, 1].map((idx) => {
            const b = sheet.qualitativeBoxes[idx];
            return (
              <div key={idx} className="border border-slate-700 flex flex-col justify-between min-h-[130px]">
                <div className="p-2.5">
                  <div className="text-[9px] font-bold uppercase text-slate-700 mb-1">
                    PATIENT&apos;S FEEDBACK
                  </div>
                  <div className="text-xs whitespace-pre-wrap text-slate-900">{b.feedback}</div>
                </div>
                <div className="border-t border-slate-700 px-2.5 py-1.5 grid grid-cols-2 text-center text-[10px]">
                  <span>
                    <strong>HEALING NO.:</strong> {b.healingNo || '____'}
                  </span>
                  <span>
                    <strong>DATE:</strong> {b.date || '________'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="sm:col-span-7 border border-slate-700 flex flex-col justify-between min-h-[276px]">
          <div className="p-2.5 space-y-2">
            <div className="text-[9px] font-bold uppercase text-slate-700">
              PATIENT&apos;S FEEDBACK
            </div>
            <div className="text-xs whitespace-pre-wrap text-slate-900">
              {sheet.qualitativeBoxes[2].feedback}
            </div>
          </div>
          <div>
            <p className="px-2.5 pb-1.5 text-[10px] italic text-slate-500">
              e.g. &ldquo;I usually don&apos;t like to go out, but after the previous healing session,
              I actually stepped out for a walk. I am feeling peaceful&rdquo; OR &ldquo;Today, I was
              about to get into a physical fight, but I walked away&rdquo;
            </p>
            <div className="border-t border-slate-700 px-2.5 py-1.5 grid grid-cols-2 text-center text-[10px]">
              <span>
                <strong>HEALING NO.:</strong> {sheet.qualitativeBoxes[2].healingNo || '____'}
              </span>
              <span>
                <strong>DATE:</strong> {sheet.qualitativeBoxes[2].date || '________'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 text-[10px] text-slate-500 text-right">{footerText}</div>
    </div>
  );
};

export const DocumentPreview: React.FC<DocumentPreviewProps> = ({
  record,
  onBack,
  onEdit,
  onExportPdf,
  onExportDocx,
  isExporting,
}) => {
  const p = record.patientSection;
  const ac = record.additionalComments;

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Toolbar (hidden on print) */}
      <div className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-3 shadow-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <div>
              <h1 className="text-sm font-bold text-slate-900">
                Document Preview — {p.patientName || 'Untitled Patient'}
              </h1>
              <p className="text-xs text-slate-500">
                6-Page ACPH Healing Data Sheet · Status:{' '}
                <span className="font-semibold uppercase">{record.status}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Record
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={onExportPdf}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              EXPORT AS PDF
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={onExportDocx}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              EXPORT AS WORD (DOCX)
            </button>
          </div>
        </div>
      </div>

      {/* Printable 6-page document sheets */}
      <div className="print-only-container space-y-8 px-4 pt-6">
        {/* PAGE 1 */}
        <div className="print-page mx-auto w-full max-w-[820px] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm">
          <div className="flex items-center justify-between mb-5">
            <div className="border border-slate-700 px-2.5 py-1 text-center">
              <div className="text-sm font-black leading-none">PH</div>
              <div className="text-[7px] font-bold uppercase tracking-wider">Pranic Healing</div>
            </div>
            <h2 className="text-lg font-bold uppercase tracking-wide text-slate-900">
              CONFIDENTIAL HEALING DATA SHEET
            </h2>
            <div className="w-12" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
            <div className="border border-slate-700 p-3 text-xs space-y-1.5">
              <div>
                <strong>PATIENT&apos;S NAME:</strong> {p.patientName || '—'}
              </div>
              <div className="flex flex-wrap gap-3">
                <span>
                  <strong>AGE:</strong> {p.age || '—'}
                </span>
                <span>
                  <strong>GENDER:</strong>{' '}
                  {choiceMark(p.gender === 'M')} M&nbsp;&nbsp;
                  {choiceMark(p.gender === 'F')} F&nbsp;&nbsp;
                  {choiceMark(p.gender === 'Other')} Other
                </span>
                <span>
                  <strong>MARITAL STATUS:</strong>{' '}
                  {(['SINGLE', 'MARRIED', 'OTHERS'] as const).map((status) => (
                    <React.Fragment key={status}>
                      {choiceMark(p.maritalStatus === status)} {status}{' '}
                    </React.Fragment>
                  ))}
                </span>
              </div>
              <div>
                <strong>EMAIL:</strong> {p.email || '—'}
              </div>
              <div>
                <strong>CONTACT / WHATSAPP:</strong> {p.contactWhatsapp || '—'}
              </div>
              <div>
                <strong>OCCUPATION:</strong> {p.occupation || '—'}
              </div>
            </div>

            <div className="border border-slate-700 p-3 text-xs space-y-1.5">
              <div>
                <strong>ADDRESS LINE 1 &amp; 2:</strong>
                <div className="whitespace-pre-wrap mt-0.5">{p.addressLine1And2 || '—'}</div>
              </div>
              <div>
                <strong>CITY:</strong> {p.city || '—'}
              </div>
              <div className="flex gap-4">
                <span>
                  <strong>STATE:</strong> {p.state || '—'}
                </span>
                <span>
                  <strong>ZIP / PINCODE:</strong> {p.zipPincode || '—'}
                </span>
              </div>
            </div>
          </div>

          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
            PATIENT&apos;S CONDITION
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 mb-5">
            <div className="sm:col-span-7 border border-slate-700 p-3 text-xs flex flex-col justify-between min-h-[170px]">
              <div>
                <div className="font-bold uppercase text-[10px] mb-1">
                  MEDICAL CONDITION / DIAGNOSIS
                </div>
                <div className="whitespace-pre-wrap text-slate-900">
                  {p.medicalConditionDiagnosis || '—'}
                </div>
              </div>
              <div className="mt-3 pt-2 border-t border-slate-200 text-[10px] text-slate-600">
                <p>Please state the main ailment that will be treated</p>
                <p>Please attach any medical report that are available</p>
                <p>Highlight important data point in it (e.g. sugar level etc)</p>
                {p.attachments.length > 0 && (
                  <p className="mt-1 font-semibold text-slate-800">
                    Attachments: {p.attachments.map((a) => `${a.name} (${formatFileSize(a.size)})`).join(', ')}
                  </p>
                )}
              </div>
            </div>

            <div className="sm:col-span-5 border border-slate-700 p-3 text-xs space-y-2">
              <div className="font-bold uppercase text-[10px]">SYMPTOMS</div>
              <p className="text-[10px] italic text-slate-500">
                e.g. for Lower back pain : (1) pain in the lower back, (2) unable to bend forward
                (3) walking problem
              </p>
              <div className="border-t border-slate-300 pt-1">
                <strong>SYMPTOM 1:</strong> {p.symptom1 || '—'}
              </div>
              <div className="border-t border-slate-300 pt-1">
                <strong>SYMPTOM 2:</strong> {p.symptom2 || '—'}
              </div>
              <div className="border-t border-slate-300 pt-1">
                <strong>SYMPTOM 3:</strong> {p.symptom3 || '—'}
              </div>
              <div className="border-t border-slate-300 pt-1">
                <strong>SYMPTOM 4:</strong> {p.symptom4 || '—'}
              </div>
            </div>
          </div>

          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
            DECLARATION
          </h3>
          <div className="space-y-1.5 text-xs mb-4">
            <p>
              {choiceMark(p.declarationComplementMedicine)} I understand that Pranic Healing is
              not meant to replace conventional medicine but rather to complement it
            </p>
            <p>
              {choiceMark(p.declarationReleaseLiability)} I hereby release the person or
              organizations providing Pranic Healing from any liabilities as a result of the
              services received by me.
            </p>
            <p>
              {choiceMark(p.declarationTestimonialConsent)} I hereby give my consent to the healer
              to use this testimonial for his Pranic Healing Certification program
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-300 pt-3 mb-4 text-xs">
            <div className="document-field border border-slate-300 rounded-md p-2.5 text-center">
              <strong className="block">SIGNATURE OF THE PATIENT</strong>
              {p.signatureOfPatientImage && (
                <img
                  src={p.signatureOfPatientImage}
                  alt="Patient signature"
                  className="mx-auto mt-2 max-h-14 max-w-full object-contain"
                />
              )}
              {p.signatureOfPatient && <div className="mt-1 break-words">{p.signatureOfPatient}</div>}
              {!p.signatureOfPatient && !p.signatureOfPatientImage && <div className="mt-1">—</div>}
            </div>
            <div className="document-field border border-slate-300 rounded-md p-2.5 text-center">
              <strong>DATE:</strong> {p.declarationDate || '—'}
            </div>
            <div className="document-field border border-slate-300 rounded-md p-2.5 text-center">
              <strong>NAME OF THE HEALER:</strong> {p.nameOfHealer || '—'}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
            <div className="sm:col-span-8 border border-slate-700 p-3 text-xs flex flex-col justify-between min-h-[120px]">
              <div>
                <div className="font-bold uppercase text-[10px] mb-1">HEALING DETAILS</div>
                <div className="whitespace-pre-wrap">{p.healingDetails || '—'}</div>
              </div>
              <p className="mt-2 text-[10px] text-slate-600">
                Mention the protocol / technique used. If from Marilette, attach the protocol
              </p>
            </div>
            <div className="sm:col-span-4 border border-slate-700 text-xs divide-y divide-slate-700">
              <div className="p-2.5">
                <div className="font-bold uppercase text-[10px]">BASIC BOOK PG. NO.</div>
                <div className="mt-0.5">{p.basicBookPgNo || '—'}</div>
              </div>
              <div className="p-2.5">
                <div className="font-bold uppercase text-[10px]">ADVANCED BOOK PG. NO.</div>
                <div className="mt-0.5">{p.advancedBookPgNo || '—'}</div>
              </div>
              <div className="p-2.5">
                <div className="font-bold uppercase text-[10px]">PSYCHOTHERAPY PG. NO.</div>
                <div className="mt-0.5">{p.psychotherapyPgNo || '—'}</div>
              </div>
            </div>
          </div>

          <div className="mt-4 text-[10px] text-slate-500">ACPH GUIDEBOOK 22</div>
        </div>

        {/* PAGE 2 (Scanning Sheets) */}
        {record.scanningSheets.map((sheet, sIdx) => {
          const majorRows = sheet.rows.filter((r) => r.category === 'major');
          const minorRows = sheet.rows.filter((r) => r.category === 'minor');
          const organRows = sheet.rows.filter((r) => r.category === 'organ_mini');
          return (
            <div
              key={sheet.id}
              className="print-page mx-auto w-full max-w-[820px] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm"
            >
              <div className="flex items-start justify-between gap-4 mb-3">
                <div className="border border-slate-700 px-2.5 py-1 text-center min-w-[88px]">
                  <div className="text-[9px] font-bold uppercase">HEALING NUMBER</div>
                  <div className="text-sm font-bold">{sheet.healingNumber || ' '}</div>
                </div>
                <div className="text-center flex-1">
                  <h2 className="text-base font-bold uppercase tracking-wide">
                    SCANNING RESULTS - BEFORE &amp; AFTER HEALING
                    {sIdx > 0 ? ` (SHEET ${sIdx + 1})` : ''}
                  </h2>
                  <p className="text-[11px] text-slate-700">
                    U (underactivated) - O (overactivated) - N (normal) - C (congested) - D
                    (depleted)
                  </p>
                </div>
                <div className="w-16" />
              </div>

              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-50">
                    <th colSpan={2} rowSpan={2} className="border border-slate-700 px-2 py-1 text-left">
                      Chakra / Organ Name
                    </th>
                    <th colSpan={2} className="border border-slate-700 px-2 py-1 text-center">
                      ENERGY LEVEL (C/D/N)
                    </th>
                    <th colSpan={2} className="border border-slate-700 px-2 py-1 text-center">
                      ACTIVATION LEVEL (U/O/N)
                    </th>
                  </tr>
                  <tr className="bg-slate-50">
                    <th className="border border-slate-700 px-2 py-1 text-center">Before Healing</th>
                    <th className="border border-slate-700 px-2 py-1 text-center">After Healing</th>
                    <th className="border border-slate-700 px-2 py-1 text-center">Before Healing</th>
                    <th className="border border-slate-700 px-2 py-1 text-center">After Healing</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: 'MAJOR CHAKRAS', rows: majorRows },
                    { label: 'MINOR CHAKRAS', rows: minorRows },
                    { label: 'ORGANS & MINI CHAKRAS', rows: organRows },
                  ].map((group) =>
                    group.rows.map((r, rIdx) => (
                      <tr key={r.id}>
                        {rIdx === 0 && (
                          <th
                            rowSpan={group.rows.length}
                            className="border border-slate-700 bg-slate-50 px-1 py-1 text-[9px] font-bold uppercase w-16 text-center"
                          >
                            {group.label}
                          </th>
                        )}
                        <td className="border border-slate-700 px-2 py-1 font-medium">
                          {r.name || '\u00A0'}
                        </td>
                        <td className="border border-slate-700 px-2 py-1 text-center font-bold">
                          {r.energyBefore || '\u00A0'}
                        </td>
                        <td className="border border-slate-700 px-2 py-1 text-center font-bold">
                          {r.energyAfter || '\u00A0'}
                        </td>
                        <td className="border border-slate-700 px-2 py-1 text-center font-bold">
                          {r.activationBefore || '\u00A0'}
                        </td>
                        <td className="border border-slate-700 px-2 py-1 text-center font-bold">
                          {r.activationAfter || '\u00A0'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              <p className="mt-3 text-[10px] italic text-slate-600">
                Note : No. of scanning sheets to be submitted will be as per your foundation
                guidelines, please connect with your foundation for the same
              </p>
              <div className="mt-2 text-[10px] text-slate-500 text-right">ACPH GUIDEBOOK 23</div>
            </div>
          );
        })}

        {/* PAGE 3 */}
        <FeedbackPagePreview
          sheet={record.primaryFeedback}
          symptomNames={[record.patientSection.symptom1, record.patientSection.symptom2, record.patientSection.symptom3, record.patientSection.symptom4]}
          footerText="ACPH GUIDEBOOK 24"
        />

        {/* PAGE 4+ */}
        {record.continuationSheets.map((cont, idx) => (
          <FeedbackPagePreview
            key={cont.id}
            sheet={cont}
            symptomNames={[record.patientSection.symptom1, record.patientSection.symptom2, record.patientSection.symptom3, record.patientSection.symptom4]}
            footerText="ACPH GUIDEBOOK 25"
            continuationLabel={`Continuation Sheet ${idx + 1}`}
          />
        ))}

        {/* PAGE 5 */}
        <div className="print-page mx-auto w-full max-w-[820px] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm">
          <div className="text-center mb-4">
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">
              HEALER&apos;S UNDERSTANDING OF PROTOCOL USED
            </h2>
            <p className="text-xs text-slate-700 mt-1">
              Name the treated chakras and explain why have they been treated with these specific
              colors for this ailment
            </p>
          </div>

          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-slate-50">
                <th className="border border-slate-700 px-2.5 py-2 text-left w-1/3">
                  CHAKRAS / ORGANS / AFFECTED PARTS AND REASON FOR TREATING THEM IN THIS HEALING
                </th>
                <th className="border border-slate-700 px-2.5 py-2 text-left w-1/3">
                  CLEANSING COLORS AND THEIR PROPERTIES USED IN THIS PROTOCOL
                </th>
                <th className="border border-slate-700 px-2.5 py-2 text-left w-1/3">
                  ENERGISING COLORS AND THEIR PROPERTIES USED IN THIS PROTOCOL
                </th>
              </tr>
              <tr className="bg-slate-50/70 italic text-slate-600 text-[10px]">
                <td className="border border-slate-700 px-2.5 py-1.5">
                  e.g. case of lower back pain (1 chakra per row)
                  <br />
                  Front &amp; back SP &amp; Liver (suppressed emotions)
                </td>
                <td className="border border-slate-700 px-2.5 py-1.5">
                  LWG (cleansing), LWO (expelling stress)
                </td>
                <td className="border border-slate-700 px-2.5 py-1.5">
                  LWG (cleansing), LWB (pain relief), LWV (increase the potency of previous colors).
                  Together they have a calming effect
                </td>
              </tr>
            </thead>
            <tbody>
              {record.protocolRows.map((row) => (
                <tr key={row.id}>
                  <td className="border border-slate-700 px-2.5 py-2 whitespace-pre-wrap align-top">
                    {row.chakrasOrgansReason || '\u00A0'}
                  </td>
                  <td className="border border-slate-700 px-2.5 py-2 whitespace-pre-wrap align-top">
                    {row.cleansingColorsProperties || '\u00A0'}
                  </td>
                  <td className="border border-slate-700 px-2.5 py-2 whitespace-pre-wrap align-top">
                    {row.energisingColorsProperties || '\u00A0'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-4 text-[10px] text-slate-500">ACPH GUIDEBOOK 26</div>
        </div>

        {/* PAGE 6 */}
        <div className="print-page mx-auto w-full max-w-[820px] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm">
          <div className="border border-slate-700 p-4 min-h-[460px] mb-5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700 mb-2">
              HEALER&apos;S ADDITIONAL COMMENTS
            </div>
            <div className="text-xs whitespace-pre-wrap leading-relaxed text-slate-900">
              {ac.healersAdditionalComments || '—'}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5 text-xs">
            <div className="border border-slate-700 p-3">
              <div className="text-[10px] font-bold uppercase text-slate-700">
                TOTAL NO. OF HEALINGS
              </div>
              <div className="mt-1 font-medium">{ac.totalNoOfHealings || '—'}</div>
            </div>
            <div className="border border-slate-700 p-3 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase text-slate-700">
                IS THE HEALING STILL CONTINUED?
              </span>
              <div className="flex gap-2">
                <span
                  className={`border border-slate-700 px-3 py-0.5 text-[11px] font-bold ${
                    ac.isHealingStillContinued === 'YES' ? 'bg-slate-900 text-white' : ''
                  }`}
                >
                  {choiceMark(ac.isHealingStillContinued === 'YES')} YES
                </span>
                <span
                  className={`border border-slate-700 px-3 py-0.5 text-[11px] font-bold ${
                    ac.isHealingStillContinued === 'NO' ? 'bg-slate-900 text-white' : ''
                  }`}
                >
                  {choiceMark(ac.isHealingStillContinued === 'NO')} NO
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-300 pt-3 text-xs">
            <div className="text-center">
              <strong>LAST HEALING DATE:</strong> {ac.lastHealingDate || '—'}
            </div>
            <div className="text-center">
              <strong>LAST FEEDBACK DATE:</strong> {ac.lastFeedbackDate || '—'}
            </div>
            <div className="text-center">
              <strong>SIGNATURE OF THE HEALER:</strong> {ac.signatureOfHealer || '—'}
            </div>
          </div>

          <div className="mt-4 text-[10px] text-slate-500 text-right">ACPH GUIDEBOOK 27</div>
        </div>
      </div>
    </div>
  );
};

