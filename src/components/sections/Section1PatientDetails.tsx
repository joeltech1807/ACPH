import React, { useCallback, useRef, useState } from 'react';
import Cropper, { Area } from 'react-easy-crop';
import 'react-easy-crop/react-easy-crop.css';
import { FileText, Paperclip, Trash2, Upload, Eye } from 'lucide-react';
import { AttachmentMeta, PatientSectionData } from '../../types/healingRecord';
import { createId, formatFileSize } from '../../utils/recordFactory';
import { deleteAttachmentFile, getAttachmentFile, saveAttachmentFile } from '../../db/storage';
import { recordsApi } from '../../api/client';

interface Section1PatientDetailsProps {
  recordId: string;
  data: PatientSectionData;
  onChange: (updated: PatientSectionData) => void;
  /** When true (Patient Portal), hides healer-only Healing Details / Book Page Numbers and locks Name of the Healer. */
  patientMode?: boolean;
}

export const Section1PatientDetails: React.FC<Section1PatientDetailsProps> = ({
  recordId,
  data,
  onChange,
  patientMode = false,
}) => {
  const reportInputRef = useRef<HTMLInputElement | null>(null);
  const protocolInputRef = useRef<HTMLInputElement | null>(null);
  const signatureImageInputRef = useRef<HTMLInputElement | null>(null);
  const [cropImageUrl, setCropImageUrl] = useState('');
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [signatureImageError, setSignatureImageError] = useState('');

  const updateField = <K extends keyof PatientSectionData>(
    key: K,
    value: PatientSectionData[K]
  ) => {
    onChange({ ...data, [key]: value });
  };

  const onCropComplete = useCallback((_area: Area, areaPixels: Area) => {
    setCroppedAreaPixels(areaPixels);
  }, []);

  const chooseSignatureImage = (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setSignatureImageError('Choose a PNG or JPEG image.');
      return;
    }
    setSignatureImageError('');
    setCropImageUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return URL.createObjectURL(file);
    });
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCroppedAreaPixels(null);
  };

  const applySignatureCrop = async () => {
    if (!cropImageUrl || !croppedAreaPixels) return;
    try {
      const image = new Image();
      image.src = cropImageUrl;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Could not load the selected image.'));
      });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(croppedAreaPixels.width);
      canvas.height = Math.round(croppedAreaPixels.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image cropping is unavailable in this browser.');
      context.drawImage(
        image,
        croppedAreaPixels.x,
        croppedAreaPixels.y,
        croppedAreaPixels.width,
        croppedAreaPixels.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const imagePixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let offset = 0; offset < imagePixels.data.length; offset += 4) {
        const luminance = Math.round(
          imagePixels.data[offset] * 0.299 +
          imagePixels.data[offset + 1] * 0.587 +
          imagePixels.data[offset + 2] * 0.114,
        );
        imagePixels.data[offset] = luminance;
        imagePixels.data[offset + 1] = luminance;
        imagePixels.data[offset + 2] = luminance;
      }
      context.putImageData(imagePixels, 0, 0);
      updateField('signatureOfPatientImage', canvas.toDataURL('image/png'));
      URL.revokeObjectURL(cropImageUrl);
      setCropImageUrl('');
      if (signatureImageInputRef.current) signatureImageInputRef.current.value = '';
    } catch (error) {
      setSignatureImageError(error instanceof Error ? error.message : 'Could not crop the selected image.');
    }
  };

  const cancelSignatureCrop = () => {
    if (cropImageUrl) URL.revokeObjectURL(cropImageUrl);
    setCropImageUrl('');
    if (signatureImageInputRef.current) signatureImageInputRef.current.value = '';
  };

  const handleFileUpload = async (
    files: FileList | null,
    category: 'medical_report' | 'protocol'
  ) => {
    if (!files || files.length === 0) return;
    const added: AttachmentMeta[] = [];
    for (const file of Array.from(files)) {
      const id = createId('att');
      const mimeType = file.type || 'application/octet-stream';
      await saveAttachmentFile(recordId, file, id).catch(() => {});
      await recordsApi.uploadAttachment(recordId, { id, name: file.name, mimeType, size: file.size, category }, file).catch(() => {});
      added.push({
        id,
        name: file.name,
        mimeType,
        size: file.size,
        uploadedAt: new Date().toISOString(),
        category,
      });
    }
    onChange({
      ...data,
      attachments: [...data.attachments, ...added],
    });
  };

  const handleRemoveAttachment = async (attachmentId: string) => {
    await deleteAttachmentFile(attachmentId).catch(() => {});
    await recordsApi.deleteAttachment(recordId, attachmentId).catch(() => {});
    onChange({
      ...data,
      attachments: data.attachments.filter((a) => a.id !== attachmentId),
    });
  };

  const handlePreviewAttachment = async (att: AttachmentMeta) => {
    let blob: Blob | null = null;
    const stored = await getAttachmentFile(att.id).catch(() => undefined);
    if (stored) {
      blob = new Blob([stored.data], { type: stored.mimeType });
    } else {
      const remote = await recordsApi.getAttachment(recordId, att.id).catch(() => null);
      if (remote?.dataBase64) {
        const bin = atob(remote.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: remote.mimeType });
      }
    }
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const medicalReports = data.attachments.filter((a) => a.category === 'medical_report');
  const protocolFiles = data.attachments.filter((a) => a.category === 'protocol');

  return (
    <div className="@container space-y-6">
      {/* Header matching PDF Page 1 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4 gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-14 flex-col items-center justify-center rounded border border-slate-300 bg-slate-50 px-1.5">
            <span className="text-sm font-black tracking-tight text-slate-900 leading-none">PH</span>
            <span className="text-[7px] font-semibold tracking-wider text-slate-600 uppercase mt-0.5">
              Pranic Healing
            </span>
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-wide text-slate-900 uppercase">
              CONFIDENTIAL HEALING DATA SHEET
            </h2>
            <p className="text-xs text-slate-500">ACPH Guidebook – Page 22</p>
          </div>
        </div>
      </div>

      {/* A. Patient Information + Address */}
      <div className="grid grid-cols-1 @[760px]:grid-cols-2 gap-5 items-stretch">
        {/* Left Box: Patient Info */}
        <div className="@container/card min-w-0 rounded-lg border border-slate-300 bg-white p-4 space-y-4">
          <div className="border-b border-slate-200 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Patient Information
            </h3>
          </div>

          <div>
            <label
              htmlFor="patient-name"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Patient&apos;s Name
            </label>
            <input
              id="patient-name"
              type="text"
              value={data.patientName}
              onChange={(e) => updateField('patientName', e.target.value)}
              placeholder="Enter patient's full name"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 @[300px]/card:grid-cols-2 @[405px]/card:grid-cols-[minmax(64px,0.7fr)_minmax(108px,1fr)_minmax(168px,1.55fr)] gap-3">
            <div className="min-w-0">
              <label
                htmlFor="patient-age"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                Age
              </label>
              <input
                id="patient-age"
                type="text"
                value={data.age}
                onChange={(e) => updateField('age', e.target.value)}
                placeholder="Age"
                className="w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div className="min-w-0">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1">
                Gender
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['M', 'F'] as const).map((g) => {
                  const selected = data.gender === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => updateField('gender', selected ? '' : g)}
                      aria-pressed={selected}
                      className={`min-w-0 flex-1 whitespace-nowrap rounded-md border px-2 py-2 text-xs font-semibold transition-colors ${
                        selected
                          ? 'border-blue-700 bg-blue-50 text-blue-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {g === 'M' ? 'Male' : 'Female'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-w-0 @[300px]/card:col-span-2 @[405px]/card:col-span-1">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1">
                Marital Status
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {(['SINGLE', 'MARRIED', 'OTHERS'] as const).map((ms) => {
                  const selected = data.maritalStatus === ms;
                  return (
                    <button
                      key={ms}
                      type="button"
                      onClick={() => updateField('maritalStatus', selected ? '' : ms)}
                      aria-pressed={selected}
                      className={`min-w-0 flex-1 whitespace-nowrap rounded-md border px-1.5 py-2 text-[11px] font-semibold tracking-tight transition-colors ${
                        selected
                          ? 'border-blue-700 bg-blue-50 text-blue-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {ms}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="patient-email"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Email
            </label>
            <input
              id="patient-email"
              type="email"
              value={data.email}
              onChange={(e) => updateField('email', e.target.value)}
              placeholder="patient@example.com"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 @[340px]/card:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="patient-contact"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                Contact / WhatsApp
              </label>
              <input
                id="patient-contact"
                type="text"
                value={data.contactWhatsapp}
                onChange={(e) => updateField('contactWhatsapp', e.target.value)}
                placeholder="Phone or WhatsApp number"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor="patient-occupation"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                Occupation
              </label>
              <input
                id="patient-occupation"
                type="text"
                value={data.occupation}
                onChange={(e) => updateField('occupation', e.target.value)}
                placeholder="Occupation"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        {/* Right Box: Address */}
        <div className="@container/card min-w-0 rounded-lg border border-slate-300 bg-white p-4 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="border-b border-slate-200 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Address Details
              </h3>
            </div>

            <div>
              <label
                htmlFor="patient-address"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                Address Line 1 &amp; 2
              </label>
              <textarea
                id="patient-address"
                rows={3}
                value={data.addressLine1And2}
                onChange={(e) => updateField('addressLine1And2', e.target.value)}
                placeholder="Street address, apartment / building, locality"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="patient-city"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                City
              </label>
              <input
                id="patient-city"
                type="text"
                value={data.city}
                onChange={(e) => updateField('city', e.target.value)}
                placeholder="City"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 @[340px]/card:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="patient-state"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                State
              </label>
              <input
                id="patient-state"
                type="text"
                value={data.state}
                onChange={(e) => updateField('state', e.target.value)}
                placeholder="State"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor="patient-zip"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
              >
                ZIP / Pincode
              </label>
              <input
                id="patient-zip"
                type="text"
                value={data.zipPincode}
                onChange={(e) => updateField('zipPincode', e.target.value)}
                placeholder="ZIP / Pincode"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>
      </div>

      {/* B. Patient's Condition */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
          PATIENT&apos;S CONDITION
        </h3>

        <div className="grid grid-cols-1 @[760px]:grid-cols-12 gap-5">
          {/* Medical Condition / Diagnosis */}
          <div className="@[760px]:col-span-7 min-w-0 rounded-lg border border-slate-300 bg-white p-4 flex flex-col justify-between space-y-3">
            <div>
              <label
                htmlFor="medical-condition"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1.5"
              >
                Medical Condition / Diagnosis
              </label>
              <textarea
                id="medical-condition"
                rows={7}
                value={data.medicalConditionDiagnosis}
                onChange={(e) => updateField('medicalConditionDiagnosis', e.target.value)}
                placeholder="Enter medical condition / diagnosis and highlighted report data points..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
              <div className="mt-2 rounded bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600 space-y-0.5">
                <p>Please state the main ailment that will be treated</p>
                <p>Please attach any medical reports that are available</p>
                <p>Highlight important data points in the reports (e.g. sugar level etc.)</p>
              </div>
            </div>

            {/* Medical Report Attachments */}
            <div className="border-t border-slate-200 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Paperclip className="h-3.5 w-3.5" />
                  Supporting Medical Reports ({medicalReports.length})
                </span>
                <input
                  ref={reportInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                  className="hidden"
                  onChange={(e) => {
                    void handleFileUpload(e.target.files, 'medical_report');
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => reportInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Attach Medical Reports
                </button>
              </div>

              {medicalReports.length > 0 ? (
                <ul className="space-y-1.5">
                  {medicalReports.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        <span className="truncate font-medium text-slate-800">{att.name}</span>
                        <span className="shrink-0 text-slate-500">
                          ({formatFileSize(att.size)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        <button
                          type="button"
                          onClick={() => void handlePreviewAttachment(att)}
                          className="rounded p-1 text-slate-600 hover:bg-slate-200"
                          title="View attachment"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveAttachment(att.id)}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                          title="Remove attachment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-400 italic">No medical reports attached yet.</p>
              )}
            </div>
          </div>

          {/* Symptoms 1-4 */}
          <div className="@[760px]:col-span-5 min-w-0 rounded-lg border border-slate-300 bg-white p-4 space-y-3">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Symptoms
              </h4>
              <p className="mt-1 text-xs italic text-slate-500 leading-relaxed">
                e.g. for Lower back pain : (1) pain in the lower back, (2) unable to bend forward
                (3) walking problem
              </p>
            </div>

            {(
              [
                ['symptom1', 'Symptom 1'],
                ['symptom2', 'Symptom 2'],
                ['symptom3', 'Symptom 3'],
                ['symptom4', 'Symptom 4'],
              ] as const
            ).map(([fieldKey, label]) => (
              <div key={fieldKey}>
                <label
                  htmlFor={fieldKey}
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
                >
                  {label}
                </label>
                <input
                  id={fieldKey}
                  type="text"
                  value={data[fieldKey]}
                  onChange={(e) => updateField(fieldKey, e.target.value)}
                  placeholder={`Enter ${label.toLowerCase()}`}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* C. Declaration */}
      <div className="rounded-lg border border-slate-300 bg-white p-4 space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">DECLARATION</h3>
        <div className="space-y-2.5">
          <label className="flex items-start gap-3 cursor-pointer text-sm text-slate-800">
            <input
              type="checkbox"
              checked={data.declarationComplementMedicine}
              onChange={(e) => updateField('declarationComplementMedicine', e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600"
            />
            <span>
              I understand that Pranic Healing is not meant to replace conventional medicine but
              rather to complement it.
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer text-sm text-slate-800">
            <input
              type="checkbox"
              checked={data.declarationReleaseLiability}
              onChange={(e) => updateField('declarationReleaseLiability', e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600"
            />
            <span>
              I hereby release the person or organizations providing Pranic Healing from any
              liabilities as a result of the services received by me.
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer text-sm text-slate-800">
            <input
              type="checkbox"
              checked={data.declarationTestimonialConsent}
              onChange={(e) => updateField('declarationTestimonialConsent', e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600"
            />
            <span>
              I hereby give my consent to the healer to use this testimonial for his Pranic Healing
              Certification program.
            </span>
          </label>
        </div>

        {/* D. Signature Details */}
        <div className="grid grid-cols-1 @[480px]:grid-cols-2 gap-4 border-t border-slate-200 pt-4 mt-4">
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1">
              Patient Signature (Image Upload)
            </span>
            <input
              ref={signatureImageInputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              aria-label="Upload patient signature image"
              onChange={(event) => {
                chooseSignatureImage(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => signatureImageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {data.signatureOfPatientImage ? 'Replace signature image' : 'Upload signature PNG/JPEG'}
              </button>
              {data.signatureOfPatientImage && (
                <button
                  type="button"
                  onClick={() => updateField('signatureOfPatientImage', '')}
                  className="text-xs font-medium text-red-700 underline hover:text-red-800"
                >
                  Remove image
                </button>
              )}
            </div>
            {signatureImageError && <p role="alert" className="mt-1 text-xs text-red-700">{signatureImageError}</p>}
            {data.signatureOfPatientImage ? (
              <div className="mt-2 inline-block rounded border border-slate-200 bg-slate-50 p-2">
                <img
                  src={data.signatureOfPatientImage}
                  alt="Uploaded patient signature"
                  className="max-h-16 max-w-full object-contain object-left"
                />
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">
                Upload a PNG or JPEG image of the patient&apos;s signature to place on Page 1.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="name-of-healer"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Name of the Healer
            </label>
            <input
              id="name-of-healer"
              type="text"
              readOnly={patientMode}
              value={data.nameOfHealer}
              onChange={(e) => { if (!patientMode) updateField('nameOfHealer', e.target.value); }}
              placeholder="Healer's name"
              className={`w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 ${patientMode ? 'bg-slate-100 text-slate-600 cursor-not-allowed' : ''}`}
            />
            {patientMode && (
              <p className="mt-1 text-[11px] text-slate-500">Populated automatically from your assigned healer.</p>
            )}
          </div>
        </div>
      </div>

      {/* E. Healing Details + Book Page Numbers (Healer-only; hidden in Patient Portal) */}
      {!patientMode && (
      <div className="grid grid-cols-1 @[760px]:grid-cols-12 gap-5">
        <div className="@[760px]:col-span-8 min-w-0 rounded-lg border border-slate-300 bg-white p-4 space-y-3">
          <div>
            <label
              htmlFor="healing-details"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1.5"
            >
              Healing Details
            </label>
            <textarea
              id="healing-details"
              rows={6}
              value={data.healingDetails}
              onChange={(e) => updateField('healingDetails', e.target.value)}
              placeholder="Describe the healing protocol / technique used..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            <p className="mt-1.5 text-xs text-slate-600">
              Mention the protocol / technique used. If from Marilette, attach the protocol.
            </p>
          </div>

          <div className="border-t border-slate-200 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Paperclip className="h-3.5 w-3.5" />
                Protocol Attachments ({protocolFiles.length})
              </span>
              <input
                ref={protocolInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                className="hidden"
                onChange={(e) => {
                  void handleFileUpload(e.target.files, 'protocol');
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => protocolInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Attach Protocol
              </button>
            </div>

            {protocolFiles.length > 0 && (
              <ul className="space-y-1.5">
                {protocolFiles.map((att) => (
                  <li
                    key={att.id}
                    className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className="truncate font-medium text-slate-800">{att.name}</span>
                      <span className="shrink-0 text-slate-500">({formatFileSize(att.size)})</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 ml-2">
                      <button
                        type="button"
                        onClick={() => void handlePreviewAttachment(att)}
                        className="rounded p-1 text-slate-600 hover:bg-slate-200"
                        title="View attachment"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveAttachment(att.id)}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                        title="Remove attachment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="@[760px]:col-span-4 min-w-0 rounded-lg border border-slate-300 bg-white p-4 space-y-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-2">
            Reference Book Page Numbers
          </h4>

          <div>
            <label
              htmlFor="basic-book-pg"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Basic Book Page Number
            </label>
            <input
              id="basic-book-pg"
              type="text"
              value={data.basicBookPgNo}
              onChange={(e) => updateField('basicBookPgNo', e.target.value)}
              placeholder="e.g. Pg. 142"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="advanced-book-pg"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Advanced Book Page Number
            </label>
            <input
              id="advanced-book-pg"
              type="text"
              value={data.advancedBookPgNo}
              onChange={(e) => updateField('advancedBookPgNo', e.target.value)}
              placeholder="e.g. Pg. 210"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="psychotherapy-book-pg"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1"
            >
              Psychotherapy Page Number
            </label>
            <input
              id="psychotherapy-book-pg"
              type="text"
              value={data.psychotherapyPgNo}
              onChange={(e) => updateField('psychotherapyPgNo', e.target.value)}
              placeholder="e.g. Pg. 98"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>
        </div>
      </div>
      )}
      {cropImageUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="signature-crop-title">
          <div className="w-full max-w-xl rounded-xl bg-white p-5 shadow-2xl">
            <h3 id="signature-crop-title" className="text-base font-bold text-slate-900">Crop patient signature</h3>
            <p className="mt-1 text-sm text-slate-600">Drag to position the signature and adjust the crop before adding it to the document.</p>
            <div className="crop-container relative mt-4 h-72 overflow-hidden rounded-lg bg-slate-950">
              <Cropper
                image={cropImageUrl}
                crop={crop}
                zoom={zoom}
                aspect={3.4}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={onCropComplete}
                restrictPosition
                showGrid
              />
            </div>
            <label className="mt-4 flex items-center gap-3 text-sm font-medium text-slate-700">
              Zoom
              <input type="range" min={1} max={3} step={0.05} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className="flex-1 accent-blue-700" />
            </label>
            {signatureImageError && <p role="alert" className="mt-2 text-sm text-red-700">{signatureImageError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={cancelSignatureCrop} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={() => void applySignatureCrop()} disabled={!croppedAreaPixels} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">Use cropped image</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

