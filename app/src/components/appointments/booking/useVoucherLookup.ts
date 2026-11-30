"use client";

import { useEffect, useState } from "react";

import { voucherInfoFrom, type ClientVoucherOption, type VoucherInfo, type VoucherLookupResponse } from "@/lib/booking/voucherModel";

/** Looks a typed voucher code up (250ms after typing stops) while paying by voucher. */
export function useVoucherLookup(code: string, enabled: boolean): VoucherInfo {
  const [info, setInfo] = useState<VoucherInfo>({ state: "idle" });

  useEffect(() => {
    if (!enabled || !code) {
      setInfo({ state: "idle" });
      return;
    }
    let live = true;
    const id = setTimeout(() => {
      fetch(`/api/vouchers/${encodeURIComponent(code)}`)
        .then((r) => r.json())
        .then((d: VoucherLookupResponse) => {
          if (live) setInfo(voucherInfoFrom(d));
        })
        .catch(() => {
          if (live) setInfo({ state: "invalid" });
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [code, enabled]);

  return info;
}

/** The picked client's vouchers (by their record or their phone), while paying by voucher. */
export function useClientVouchers(clientId: number | null, enabled: boolean): ClientVoucherOption[] {
  const [list, setList] = useState<ClientVoucherOption[]>([]);

  useEffect(() => {
    if (!enabled || clientId == null) {
      setList([]);
      return;
    }
    let live = true;
    fetch(`/api/vouchers?clientId=${clientId}`)
      .then((r) => r.json())
      .then((d: { vouchers?: ClientVoucherOption[] }) => {
        if (live) setList(Array.isArray(d.vouchers) ? d.vouchers : []);
      })
      .catch(() => {
        if (live) setList([]);
      });
    return () => {
      live = false;
    };
  }, [clientId, enabled]);

  return list;
}
