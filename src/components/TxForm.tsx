import { TriangleAlert, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { CURRENCIES, SYP_OLD, SYP_REDENOMINATION } from '../lib/catalog';
import { dateProblem, MIN_DATE, todayLocal } from '../lib/dates';
import { parseNum, toInput } from '../lib/format';
import { unitsPerUsdNow, type Market } from '../lib/calc/market';
import { hasOwnPrice, liveTradePrice } from '../lib/calc/valuation';
import type { Asset, NewTx, Tx, TxKind } from '../lib/model';
import { fetchHistoricalUsdRate } from '../lib/prices/sources';
import { addTx, editTx } from '../state/actions';
import { useMarket } from '../state/derived';
import { errorText, toast, useStore } from '../state/store';
import { currencyName, unitLabel } from './assetText';
import { useFmt } from './Money';
import { Button, Field, Modal, NumberInput, Segmented, Select, TextArea, TextInput, useFocusFirstError } from './ui';

const ECB_CODES = new Set(['EUR', 'GBP', 'TRY', 'CHF', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'CNY', 'JPY']);

function defaultCurrency(a: Asset, main: 'USD' | 'SYP'): string {
  if (a.type === 'cash') return a.symbol === 'SYP' ? 'USD' : 'SYP';
  if (a.type === 'crypto' || a.type === 'stock') return 'USD';
  if (a.type === 'manual') return a.priceCurrency ?? main;
  return main;
}

const SIGNIFICANT_DIGITS = 6;

/**
 * A number as plain text for a field, with `decimals` decimals. Below 1 it keeps 6 significant digits
 * instead ($0.0000125 for SHIB, $0.00653595 for a Syrian pound at SYP 153 a dollar), so a small price
 * is never cut short or turned into 0. Trailing zeros are dropped, and it is never written as "1e-8",
 * which parseNum cannot read back. From 1 up, float noise is dropped too: 150,000,000.33 is not
 * "150000000.33000001".
 */
function fieldNum(v: number, decimals: number): string {
  if (!Number.isFinite(v)) return '';
  const a = Math.abs(v);
  const d = a > 0 && a < 1 ? Math.max(decimals, SIGNIFICANT_DIGITS - 1 - Math.floor(Math.log10(a))) : decimals;
  let s = v.toFixed(Math.min(20, d));
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  // The shortest text that reads back as the same number (plain digits from 1 up to 1e21).
  if (a >= 1) return String(Number(s));
  return Number(s) === 0 ? '0' : s;
}

/**
 * Today's price for one unit in the currency picked, as "Use live price" fills it in (old pounds ×100,
 * so it matches what is typed): whole pounds from SYP 1,000, cents from $100, 4 decimals below that,
 * and 6 significant digits below 1. `decimals` is what the button shows, at least the usual ones.
 */
function livePrice(asset: Asset, m: Market, kind: TxKind, currency: string): { text: string; decimals: number } | null {
  const old = currency === SYP_OLD;
  const cur = old ? 'SYP' : currency;
  const price = liveTradePrice(asset, m, kind, cur);
  if (price == null) return null;
  const live = old ? price * SYP_REDENOMINATION : price;
  const usual = cur === 'SYP' ? (live >= 1000 ? 0 : 2) : live >= 100 ? 2 : 4;
  const text = fieldNum(live, usual);
  return { text, decimals: Math.max(usual, (text.split('.')[1] ?? '').length) };
}

export function TxForm({
  open,
  onClose,
  asset,
  kind: initialKind = 'buy',
  tx,
  holdingQty = 0,
}: {
  open: boolean;
  onClose: () => void;
  asset: Asset;
  kind?: TxKind;
  tx?: Tx;
  holdingQty?: number;
}) {
  const t = useT();
  const f = useFmt();
  const m = useMarket();
  const mainCurrency = useStore((s) => s.settings.mainCurrency);
  const unit = unitLabel(asset, t);

  const [kind, setKind] = useState<TxKind>(tx?.kind ?? initialKind);
  const [date, setDate] = useState(tx?.date ?? todayLocal());
  const [qty, setQty] = useState(tx ? fieldNum(tx.quantity, 8) : '');
  const [mode, setMode] = useState<'unit' | 'total'>('unit');
  const [currency, setCurrency] = useState(tx?.currency ?? defaultCurrency(asset, mainCurrency));
  const [priceStr, setPriceStr] = useState(() => {
    if (tx) return fieldNum(tx.price, 8);
    // Dollars (or other cash) bought or sold for Syrian pounds: the price is today's exchange rate for the
    // side of the trade, as "Use live price" gives it: the 153.5 an exchange asks for a dollar, or the 153
    // it pays for one. A rate you set yourself is not filled in: it is hidden with your amounts.
    if (asset.type === 'cash' && currency === 'SYP' && !hasOwnPrice(asset)) {
      return livePrice(asset, m, kind, currency)?.text ?? '';
    }
    return '';
  });
  // The price as the form filled it in (that rate, or "Use live price"; never a saved or typed one), or
  // the total the Per unit / Total switch worked out from it. While the field still holds it, a change
  // of "Paid in" or of Buy / Sell fills in today's price for them: kept as it is, 153.5 new pounds would
  // be read as 153.5 old pounds (1.535 new), and the 153.5 an exchange asks for a dollar as what it pays.
  const [filledPrice, setFilledPrice] = useState(tx ? '' : priceStr);
  // On an edit, the price saved with the entry, or the total the Per unit / Total switch worked out from
  // it. That switch treats it like a price the form filled in, so it is never read the wrong way round;
  // "Paid in" and Buy / Sell leave it as saved.
  const savedUnit = tx ? fieldNum(tx.price, 8) : '';
  const [savedPrice, setSavedPrice] = useState(savedUnit);
  // The price per unit Total took out of the box for want of an amount to make a total of it: today's
  // price, or the saved one. Per unit picked again gives it back while the box is still empty.
  const [unitAside, setUnitAside] = useState<'live' | 'saved' | null>(null);
  const [fees, setFees] = useState(tx?.fees ? fieldNum(tx.fees, 8) : '');
  const [usdRateStr, setUsdRateStr] = useState(() =>
    tx && tx.currency !== 'USD' && tx.currency !== 'SYP' ? toInput(tx.usdRate) : toInput(unitsPerUsdNow(m, currency), 4),
  );
  const [usdRateTouched, setUsdRateTouched] = useState(!!tx);
  // The dollar rate saved, typed or fetched for each currency picked before, to bring back with it.
  const usdRates = useRef<Record<string, string>>({});
  const [sypRateStr, setSypRateStr] = useState(() => (tx ? toInput(tx.sypRate, 4) : toInput(m.sypSell, 2)));
  // A new transaction starts with today's rate; an edited one with the rate saved for its own day.
  const [sypRateTouched, setSypRateTouched] = useState(!!tx);
  const [notes, setNotes] = useState(tx?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fieldsRef = useFocusFirstError(errors);
  const [saving, setSaving] = useState(false);
  const [fetchingRate, setFetchingRate] = useState(false);

  const isOld = currency === SYP_OLD;
  const storeCur = isOld ? 'SYP' : currency;
  const factor = isOld ? 1 / SYP_REDENOMINATION : 1;

  useEffect(() => {
    if (usdRateTouched || storeCur === 'USD' || storeCur === 'SYP') return;
    setUsdRateStr(toInput(unitsPerUsdNow(m, storeCur), 4));
  }, [storeCur, usdRateTouched, m]);

  // "Get rate for this date" is answered later, when "Paid in" or the date may have changed: the request
  // still waiting for its answer (a rate typed meanwhile for the currency it asks about cancels it), and
  // the currency and date the form shows now.
  const rateAsked = useRef<{ cur: string; date: string } | null>(null);
  const shown = useRef({ cur: storeCur, date });
  useEffect(() => {
    shown.current = { cur: storeCur, date };
  }, [storeCur, date]);

  const q = parseNum(qty);
  const p = parseNum(priceStr);
  const fe = parseNum(fees) ?? 0;
  const unitPrice = mode === 'unit' ? p : p != null && q ? p / q : null;
  let sypRate = parseNum(sypRateStr);
  const oldRateTyped = sypRate != null && sypRate > 2000;
  if (sypRate != null && oldRateTyped) sypRate = sypRate / SYP_REDENOMINATION;
  const usdRate = storeCur === 'USD' ? 1 : storeCur === 'SYP' ? sypRate : parseNum(usdRateStr);
  const gross = q != null && unitPrice != null ? q * unitPrice * factor : null;
  const total = gross == null ? null : kind === 'buy' ? gross + fe * factor : gross - fe * factor;
  const totalUsd = total != null && usdRate ? total / usdRate : null;
  const sellTooMuch = kind === 'sell' && q != null && q > holdingQty + (tx?.kind === 'sell' ? tx.quantity : 0) + 1e-9;
  const isMetal = asset.type === 'gold' || asset.type === 'silver';
  const live = livePrice(asset, m, kind, currency);
  // A price you set yourself is your own valuation (for one house, its whole value): hidden like amounts.
  const fmtLive = hasOwnPrice(asset) ? f.money : f.price;
  const priceIsFilled = filledPrice !== '' && priceStr === filledPrice;
  const priceIsSaved = savedPrice !== '' && priceStr === savedPrice;
  // The price per unit the box stands for while it holds no figure you typed: today's (filled in, or a
  // total worked out from it), the saved one (or its total), or the one Total set aside.
  const ownPrice = priceIsFilled ? 'live' : priceIsSaved ? 'saved' : priceStr.trim() === '' ? unitAside : null;
  // A back-dated entry still holding today's dollar rate: paid in pounds, its cost in dollars comes out
  // wrong; paid in anything else, its profit in pounds does.
  const todaysRateOnOldDate = !sypRateTouched && sypRateStr.trim() !== '' && date !== '' && date !== todayLocal();

  /** Today's price again, for a new side or "Paid in", while the field still holds the form's own figure. */
  function refill(nextKind: TxKind, next: string) {
    if (!priceIsFilled) return;
    const now = livePrice(asset, m, nextKind, next);
    // In Total mode, once an amount turned it into a total, the field holds today's price times the amount.
    const s = now == null ? '' : mode === 'total' && q ? fieldNum(Number(now.text) * q, 6) : now.text;
    if (mode === 'total' && !q) {
      // With no amount that is today's price per unit, so the switch goes back to Per unit as "Use live
      // price" does: under "Total paid" it would be read as the total, and 10 g saved at a tenth of it.
      // With no price at all the box is only emptied: Total stays, and Per unit gives today's price back.
      if (s) setMode('unit');
      else setUnitAside('live');
    }
    setPriceStr(s);
    setFilledPrice(s);
  }

  function changeKind(next: TxKind) {
    refill(next, currency);
    setKind(next);
  }

  function changeCurrency(next: string) {
    refill(kind, next);
    const nextStore = next === SYP_OLD ? 'SYP' : next;
    if (nextStore !== storeCur) {
      // A dollar rate belongs to the currency it was saved, typed or fetched for: it never carries over to
      // another currency, and comes back when its own is picked again. Any other currency, or one whose
      // box was left empty, starts from today's rate (the effect above).
      if (storeCur !== 'USD' && storeCur !== 'SYP') {
        if (usdRateTouched && usdRateStr.trim() !== '') usdRates.current[storeCur] = usdRateStr;
        else delete usdRates.current[storeCur];
      }
      const kept = usdRates.current[nextStore];
      if (kept != null) setUsdRateStr(kept);
      setUsdRateTouched(kept != null);
    }
    setCurrency(next);
  }

  async function getHistoricalRate() {
    const ask = { cur: storeCur, date };
    rateAsked.current = ask;
    setFetchingRate(true);
    try {
      const r = await fetchHistoricalUsdRate(ask.date, ask.cur);
      // Not filled in once the date changed (it is the rate of another day), or once a rate was typed for
      // its currency meanwhile (that one stays).
      if (!r || rateAsked.current !== ask || shown.current.date !== ask.date) return;
      if (shown.current.cur === ask.cur) {
        setUsdRateStr(toInput(r, 4));
        setUsdRateTouched(true);
      } else {
        // "Paid in" changed meanwhile: a euro rate in the lira's box would be read as lira. It is kept for
        // its own currency instead, and comes back with it like a rate typed for it.
        usdRates.current[ask.cur] = toInput(r, 4);
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      if (rateAsked.current === ask) rateAsked.current = null;
      setFetchingRate(false);
    }
  }

  async function submit() {
    const e: Record<string, string> = {};
    const badDate = dateProblem(date);
    if (badDate) e.date = { missing: t.common.required, tooEarly: t.common.dateTooEarly, future: t.common.dateInFuture }[badDate];
    if (q == null) e.qty = qty.trim() ? t.common.enterNumber : t.common.required;
    else if (q <= 0) e.qty = t.common.mustBePositive;
    if (p == null) e.price = priceStr.trim() ? t.common.enterNumber : t.common.required;
    else if (p < 0) e.price = t.common.notNegative;
    // Fees add to the cost: negative ones would lower it without limit (no fees at all is fine).
    if (fees.trim() && parseNum(fees) == null) e.fees = t.common.enterNumber;
    else if (fe < 0) e.fees = t.common.notNegative;
    // A rate of 0 would leave the cost in pounds unknown, so the profit in pounds would disappear.
    if (sypRateStr.trim() && sypRate == null) e.sypRate = t.common.enterNumber;
    else if (sypRate != null && sypRate <= 0) e.sypRate = t.common.mustBePositive;
    else if (storeCur === 'SYP' && sypRate == null) e.sypRate = t.common.required;
    if (storeCur !== 'USD' && storeCur !== 'SYP') {
      if (usdRate == null) e.usdRate = usdRateStr.trim() ? t.common.enterNumber : t.common.required;
      else if (usdRate <= 0) e.usdRate = t.common.mustBePositive;
    }
    setErrors(e);
    if (Object.keys(e).length || q == null || unitPrice == null || usdRate == null) return;

    const data: NewTx = {
      assetId: asset.id,
      kind,
      date,
      quantity: q,
      price: unitPrice * factor,
      currency: storeCur,
      fees: fe * factor,
      usdRate,
      sypRate: sypRate ?? null,
      notes: notes.trim(),
    };
    setSaving(true);
    try {
      if (tx) await editTx(tx.id, data);
      else await addTx(data);
      onClose();
    } catch (err) {
      toast(`${t.common.somethingWrong}: ${errorText(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  const title = tx ? t.txForm.titleEdit : kind === 'buy' ? t.txForm.titleBuy : t.txForm.titleSell;

  return (
    <Modal
      open={open}
      title={`${title} · ${asset.name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <div ref={fieldsRef} className="grid grid-cols-2 gap-x-4 gap-y-4">
        <div className="col-span-2">
          <Segmented
            aria-label={t.txForm.kind}
            value={kind}
            onChange={changeKind}
            options={[
              { value: 'buy', label: t.asset.buy },
              { value: 'sell', label: t.asset.sell },
            ]}
          />
        </div>

        <Field label={t.txForm.date} error={errors.date}>
          {(id) => <TextInput id={id} type="date" value={date} min={MIN_DATE} max={todayLocal()} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={t.txForm.amount(unit)} error={errors.qty ?? (sellTooMuch ? t.asset.oversold : null)}>
          {(id) => <NumberInput id={id} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" />}
        </Field>

        <Field
          label={mode === 'unit' ? t.txForm.perUnit(unit) : kind === 'buy' ? t.txForm.totalPaid : t.txForm.totalReceived}
          aside={
            <Segmented
              size="sm"
              aria-label={t.txForm.priceMode}
              value={mode}
              onChange={(v) => {
                // Converting again for the mode already selected would multiply or divide the price
                // by the amount a second time (Segmented skips that click too).
                if (v === mode) return;
                let aside: typeof unitAside = null;
                if (q && p != null) {
                  const s = fieldNum(v === 'total' ? p * q : p / q, 6);
                  // Worked out from a price the form filled in, it is still the form's own to refill;
                  // worked out from the saved one, the saved one's.
                  if (priceIsFilled) setFilledPrice(s);
                  if (priceIsSaved) setSavedPrice(s);
                  setPriceStr(s);
                } else if (ownPrice) {
                  // With no amount the form's own figure, or the saved one, cannot be converted, and kept it
                  // would be read the other way (a price per g as the total paid, or a total as the price
                  // of one gram). Total stays empty for the total to be typed; Per unit gets the price back:
                  // today's, for the currency and side picked by then, or the saved one.
                  const s = v === 'total' ? '' : ownPrice === 'saved' ? savedUnit : (live?.text ?? '');
                  if (v === 'total') aside = ownPrice;
                  setPriceStr(s);
                  if (ownPrice === 'saved') setSavedPrice(s);
                  else setFilledPrice(s);
                }
                setUnitAside(aside);
                setMode(v);
              }}
              options={[
                { value: 'unit', label: t.txForm.modeUnit(unit) },
                { value: 'total', label: t.txForm.total },
              ]}
            />
          }
          error={errors.price}
        >
          {(id) => (
            <>
              <NumberInput id={id} value={priceStr} onChange={(e) => setPriceStr(e.target.value)} placeholder="0" />
              {live != null && (
                <button
                  type="button"
                  title={t.txForm.liveHint}
                  onClick={() => {
                    setMode('unit');
                    setPriceStr(live.text);
                    setFilledPrice(live.text);
                    setUnitAside(null);
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 rounded text-xs font-medium text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  <Zap className="h-3 w-3" aria-hidden />
                  {t.txForm.useLive(`${fmtLive(Number(live.text), storeCur, { decimals: live.decimals })} / ${unit}`)}
                </button>
              )}
            </>
          )}
        </Field>
        <Field label={kind === 'buy' ? t.txForm.paidIn : t.txForm.receivedIn} hint={isOld ? t.txForm.oldNote : undefined}>
          {(id) => (
            <Select id={id} value={currency} onChange={(e) => changeCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {currencyName(c.code, f.lang)}
                </option>
              ))}
              <option value={SYP_OLD}>{t.txForm.sypOld}</option>
            </Select>
          )}
        </Field>

        <Field
          label={isMetal && kind === 'buy' ? t.txForm.makingCharge : t.txForm.fees}
          optional
          hint={t.txForm.feesHelp}
          error={errors.fees}
        >
          {(id) => <NumberInput id={id} value={fees} onChange={(e) => setFees(e.target.value)} placeholder="0" />}
        </Field>
        {storeCur !== 'USD' && storeCur !== 'SYP' ? (
          <Field label={t.txForm.usdRate(storeCur)} error={errors.usdRate}>
            {(id) => (
              <div className="flex gap-2">
                <NumberInput
                  id={id}
                  value={usdRateStr}
                  onChange={(e) => {
                    setUsdRateStr(e.target.value);
                    setUsdRateTouched(true);
                    if (rateAsked.current?.cur === storeCur) rateAsked.current = null;
                  }}
                />
                {ECB_CODES.has(storeCur) && date !== todayLocal() && (
                  <Button size="sm" className="h-9" loading={fetchingRate} onClick={getHistoricalRate}>
                    {t.txForm.fetchRate}
                  </Button>
                )}
              </div>
            )}
          </Field>
        ) : (
          <div />
        )}

        <Field
          className="col-span-2"
          label={t.txForm.sypRate}
          optional={storeCur !== 'SYP'}
          error={errors.sypRate}
          hint={
            oldRateTyped && sypRate != null
              ? `${t.txForm.oldNote} → ${f.num(sypRate, 2, 2)}`
              : `${t.txForm.sypRateHelp}${sypRate ? ` (${t.common.old(f.num(sypRate * 100, 0))})` : ''}`
          }
        >
          {(id) => (
            <>
              <NumberInput
                id={id}
                value={sypRateStr}
                onChange={(e) => {
                  setSypRateStr(e.target.value);
                  setSypRateTouched(true);
                }}
                className="max-w-[220px]"
              />
              <div aria-live="polite">
                {todaysRateOnOldDate && (
                  <p className="mt-1.5 flex items-start gap-1.5 text-xs text-warn">
                    <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                    {t.txForm.backdatedRate(f.date(date), storeCur === 'SYP')}
                  </p>
                )}
              </div>
            </>
          )}
        </Field>

        <Field label={t.txForm.notes} optional className="col-span-2">
          {(id) => <TextArea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
      </div>

      {total != null && (
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-surface-2 px-4 py-3 text-sm">
          <span className="text-ink-2">{t.txForm.total}</span>
          <span className="tnum font-semibold text-ink">
            {f.price(total, storeCur)}
            {storeCur !== 'USD' && totalUsd != null && <span className="ms-2 font-normal text-muted">{t.txForm.approxUsd(f.price(totalUsd, 'USD'))}</span>}
          </span>
        </div>
      )}
    </Modal>
  );
}
