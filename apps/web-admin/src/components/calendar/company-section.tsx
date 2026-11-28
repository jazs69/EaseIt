'use client';

/**
 * Corporate billing: pick a saved company, or add one by GSTIN.
 *
 * ===========================================================================
 * The GSTIN check is **arithmetic, not verification**, and the UI says so.
 *
 * A GSTIN carries its own mod-36 check digit, so a typo is detectable offline
 * with certainty — that is what the green state means here, and it catches
 * every single-character error and transposition.
 *
 * What it does not mean is that the business is registered. Confirming that
 * needs credentialled GST Network access this deployment does not have, so the
 * operator types the legal name. The brief asked for a "verified Legal Name"
 * badge; inventing one would be the worst possible outcome of this feature,
 * because the legal name is the thing a tax invoice is *for* — a plausible
 * fabrication gets filed, claimed against, and found by an auditor rather than
 * by us.
 * ===========================================================================
 */

import { cn } from '@repo/ui';
import type { CompanySummary, GstinLookup } from '@repo/types';
import {
  Building2,
  Check,
  FlaskConical,
  Loader2,
  Plus,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { createCompany, lookupGstin } from '@/lib/properties-client';

const inputClass =
  'w-full rounded-lg border border-border bg-card/60 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/80 focus:border-primary focus:outline-none';

export interface CompanySectionProps {
  hotelId: string;
  companies: readonly CompanySummary[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCompanyAdded: (company: CompanySummary) => void;
}

export function CompanySection({
  hotelId,
  companies,
  selectedId,
  onSelect,
  onCompanyAdded,
}: CompanySectionProps) {
  const [adding, setAdding] = useState(false);
  const [gstin, setGstin] = useState('');
  const [lookup, setLookup] = useState<GstinLookup | null>(null);
  const [legalName, setLegalName] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);

  /** Check the number once it is the full fifteen characters. */
  useEffect(() => {
    if (gstin.length !== 15) return;

    const controller = new AbortController();
    const current = sequence.current + 1;
    sequence.current = current;

    void (async () => {
      try {
        const result = await lookupGstin(hotelId, gstin, controller.signal);
        if (sequence.current !== current) return;
        setLookup(result);
        // Prefilled, not locked: the operator can always correct it, which
        // matters most when the provider is mock and the name is invented.
        if (result.companyName !== null) setLegalName(result.companyName);
        if (result.address?.fullAddress != null) setAddress(result.address.fullAddress);
      } catch (caught) {
        if (sequence.current !== current) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setLookup(null);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [hotelId, gstin]);

  const selected = companies.find((company) => company.id === selectedId) ?? null;

  async function save(): Promise<void> {
    if (lookup === null || !lookup.isValid || legalName.trim().length === 0) return;
    setSaving(true);
    setError(null);

    try {
      const company = await createCompany(hotelId, {
        gstin: lookup.gstin,
        legalName: legalName.trim(),
        tradeName: null,
        addressLine1: address.trim() === '' ? null : address.trim(),
        city: null,
        // Read off the GSTIN's own state digits rather than asked for again.
        state: lookup.stateName,
        postalCode: null,
        email: null,
        phone: null,
        // What the client believes. The server re-runs the lookup and stores
        // its own answer, so this cannot launder a typed name into a
        // verified one.
        verification: lookup.verification,
      });

      onCompanyAdded(company);
      onSelect(company.id);
      setAdding(false);
      setGstin('');
      setLookup(null);
      setLegalName('');
      setAddress('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The company could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card/70 p-4">
      <h3 className="mb-3 flex items-center gap-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
        <span className="grid size-6 place-items-center rounded-lg bg-chart-2/15 text-chart-2">
          <Building2 className="size-3.5" aria-hidden="true" />
        </span>
        Company (optional)
      </h3>

      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
            Bill to
          </span>
          <select
            value={selectedId ?? ''}
            onChange={(event) => {
              onSelect(event.target.value === '' ? null : event.target.value);
            }}
            className={inputClass}
          >
            <option value="" className="bg-card">
              No company — guest pays
            </option>
            {companies.map((company) => (
              <option key={company.id} value={company.id} className="bg-card">
                {company.legalName} · {company.gstin}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => {
            setAdding((open) => !open);
            setError(null);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card/60 px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:border-foreground/25"
        >
          {adding ? (
            <X className="size-3" aria-hidden="true" />
          ) : (
            <Plus className="size-3" aria-hidden="true" />
          )}
          {adding ? 'Cancel' : 'Add new'}
        </button>
      </div>

      {selected !== null && !adding ? (
        <p className="mt-2 rounded-lg border border-border bg-foreground/[0.02] px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">{selected.legalName}</span>
          <br />
          <span className="tabular">{selected.gstin}</span>
          {selected.state === null ? null : ` · ${selected.state}`}
          <br />
          <span className="text-muted-foreground/80">
            This name, GSTIN and address appear on the tax invoice.
          </span>
        </p>
      ) : null}

      {adding ? (
        <div className="mt-3 flex flex-col gap-2.5 border-t border-border pt-3">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
              GSTIN
            </span>
            <input
              value={gstin}
              maxLength={15}
              onChange={(event) => {
                setGstin(event.target.value.toUpperCase().replace(/\s/g, '').slice(0, 15));
                setLookup(null);
              }}
              placeholder="27AAPFU0939F1ZV"
              className={cn(inputClass, 'tabular uppercase')}
            />
          </label>

          {gstin.length === 15 && lookup === null ? (
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              Checking…
            </p>
          ) : null}

          {lookup !== null && !lookup.isValid ? (
            <p className="flex items-start gap-1.5 rounded-lg border border-destructive/25 bg-destructive/[0.08] px-2.5 py-1.5 text-[11px] text-destructive">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              {lookup.reason}
            </p>
          ) : null}

          {lookup !== null && lookup.isValid ? (
            <>
              {/* Three visually distinct states, because they are three
                  different assurances. Green only when a live registry
                  confirmed the taxpayer; amber for synthetic development data;
                  neutral when only the check digit was checked. Collapsing
                  them into one green tick is how a fabricated name reaches a
                  tax invoice. */}
              {lookup.verification === 'VERIFIED' ? (
                <p className="flex items-start gap-1.5 rounded-lg border border-success/25 bg-success/[0.08] px-2.5 py-1.5 text-[11px] text-success">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-semibold">Verified taxpayer</span>
                    {lookup.status === null ? null : ` · ${lookup.status}`} · {lookup.stateName}
                    <br />
                    <span className="text-success/60">
                      Confirmed against the GST registry via {lookup.provider}.
                    </span>
                  </span>
                </p>
              ) : lookup.verification === 'MOCK' ? (
                <p className="flex items-start gap-1.5 rounded-lg border border-warning/30 bg-warning/[0.1] px-2.5 py-1.5 text-[11px] text-warning">
                  <FlaskConical className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-semibold">Mock data — not verified</span> ·{' '}
                    {lookup.stateName}
                    <br />
                    <span className="text-warning/70">
                      {lookup.provider === 'mock'
                        ? 'The lookup provider is set to mock, so this name is invented.'
                        : `This came from ${lookup.provider}'s test environment, which returns sample taxpayers.`}{' '}
                      It is saved tagged as MOCK and must not be used on a real invoice.
                    </span>
                  </span>
                </p>
              ) : (
                <p className="flex items-start gap-1.5 rounded-lg border border-border bg-foreground/[0.04] px-2.5 py-1.5 text-[11px] text-foreground/80">
                  <Check
                    className="mt-0.5 size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>
                    Valid GSTIN · {lookup.stateName} · PAN {lookup.pan}
                    <br />
                    <span className="text-muted-foreground">
                      {lookup.reason ??
                        'The number checks out arithmetically but was not verified against the registry. Enter the legal name exactly as registered.'}
                    </span>
                  </span>
                </p>
              )}

              {lookup.address?.fullAddress == null ? null : (
                <p className="rounded-lg border border-border bg-foreground/[0.02] px-2.5 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  <span className="text-[10px] tracking-wider text-muted-foreground/80 uppercase">
                    Registered address
                  </span>
                  <br />
                  {lookup.address.fullAddress}
                </p>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  Registered legal name <span className="text-destructive">*</span>
                </span>
                <input
                  value={legalName}
                  onChange={(event) => {
                    setLegalName(event.target.value);
                  }}
                  placeholder="As printed on the GST certificate"
                  className={inputClass}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                  Principal place of business
                </span>
                <input
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value);
                  }}
                  className={inputClass}
                />
              </label>

              {error !== null ? <p className="text-[11px] text-destructive">{error}</p> : null}

              <button
                type="button"
                onClick={() => {
                  void save();
                }}
                disabled={saving || legalName.trim().length === 0}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-[11px] font-semibold text-background transition hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null}
                Save &amp; add company
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
