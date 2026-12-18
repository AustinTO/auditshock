import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { apiClient } from '../lib/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface Props {
  auditId: string;
  doc: {
    id: string;
    original_filename: string;
    mime_type?: string;
  };
  initialPage?: number;
}

export function PdfEvidenceViewer({ auditId, doc, initialPage = 1 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [pageCount, setPageCount] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isPdf = /\.pdf$/i.test(doc.original_filename) || doc.mime_type === 'application/pdf';
  const isImage = /\.(png|jpe?g|webp)$/i.test(doc.original_filename) || /^image\//i.test(doc.mime_type || '');

  useEffect(() => {
    setPageNumber(initialPage);
  }, [doc.id, initialPage]);

  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setImageUrl(null);

    apiClient
      .downloadDocumentBytes(auditId, doc.id)
      .then(async (buf) => {
        if (!active) return;
        setBytes(buf);
        if (isPdf) {
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) });
          const loaded = await loadingTask.promise;
          if (!active) return;
          setPdfDoc(loaded);
          setPageCount(loaded.numPages);
          setPageNumber((prev) => Math.min(Math.max(1, prev), loaded.numPages));
        } else if (isImage) {
          const blob = new Blob([buf], { type: doc.mime_type || 'image/jpeg' });
          createdObjectUrl = URL.createObjectURL(blob);
          setImageUrl(createdObjectUrl);
        }
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Unable to load original document.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [auditId, doc.id, doc.mime_type, isImage, isPdf]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;

    pdfDoc
      .getPage(pageNumber)
      .then(async (page: any) => {
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) return;
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: context, viewport }).promise;
      })
      .catch(() => {
        if (!cancelled) setError('Unable to render PDF page.');
      });

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, scale]);

  function handleDownloadOriginal() {
    if (!bytes) return;
    const blob = new Blob([bytes], { type: doc.mime_type || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.original_filename || 'document';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid" style={{ gap: 10 }}>
      <div className="space-between">
        <div className="row">
          <strong style={{ fontSize: 14 }}>{doc.original_filename}</strong>
          {isPdf && (
            <span className="muted" style={{ fontSize: 13 }}>
              Page {pageNumber} of {pageCount}
            </span>
          )}
        </div>
        <div className="row">
          {isPdf && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pageNumber <= 1}
                onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pageNumber >= pageCount}
                onClick={() => setPageNumber((p) => Math.min(pageCount, p + 1))}
              >
                Next
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
              >
                -
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))))}
              >
                +
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!bytes}
            onClick={handleDownloadOriginal}
          >
            Download Original
          </button>
        </div>
      </div>

      <div className="pdf-stage">
        {loading && <p className="muted">Loading private document...</p>}
        {error && <p style={{ color: 'var(--red)' }}>{error}</p>}
        {!loading && !error && isPdf && <canvas ref={canvasRef} style={{ maxWidth: '100%' }} />}
        {!loading && !error && imageUrl && (
          <img
            src={imageUrl}
            alt={doc.original_filename}
            style={{ maxWidth: '100%', borderRadius: 6 }}
          />
        )}
        {!loading && !error && !isPdf && !isImage && (
          <p className="muted">
            Preview unavailable for this file type. Use &ldquo;Download Original&rdquo; to inspect it locally.
          </p>
        )}
      </div>
    </div>
  );
}
