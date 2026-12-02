// Danh mục hiển thị cho giao diện (chạy ở server, chỉ dữ liệu hiển thị): đọc bộ dữ liệu hiện hành (core/dataset-context).
// Layout dùng bộ mặc định; /api/catalog dựng lại theo bộ dữ liệu của phiên.
import type { Catalog, Service } from "@/components/types";
import { SAMPLES } from "@/core/samples";
import { serviceApis } from "@/services/registry";
import { BUS_PRESETS } from "@/services/bus/api";
import { UTILITY_PRESETS } from "@/services/utility/api";
import { DATA_PRESETS } from "@/services/mobile/api";
import { MOVIE_PRESETS } from "@/services/movie/api";
import * as busData from "@/services/bus/data";
import * as movieData from "@/services/movie/data";
import * as utilityData from "@/services/utility/data";
import * as mobileData from "@/services/mobile/data";

/** Danh mục tĩnh cho giao diện (server): câu mẫu, dịch vụ đã nối, tên hiển thị, kịch bản nhà cung cấp. Không chứa bí mật. */
export function catalog(): Catalog {
  const payees = Object.fromEntries([busData, movieData, utilityData, mobileData]
    .flatMap((c) => c.verifiedPayees.map((p) => [p.id, p.name] as const)));
  const contactName = (id: string) => mobileData.contacts.find((c) => c.id === id)?.name ?? id;
  return {
    samples: SAMPLES.filter((x) => !x.hidden).map(({ service, label, text, icon }) => ({ service, label, text, icon })),
    services: Object.keys(serviceApis) as Service[],
    payees,
    names: Object.fromEntries([
      ...utilityData.providers.map((p) => [p.id, p.name] as const),
      ...mobileData.carriers.map((c) => [c.id, c.name] as const),
      ...mobileData.contacts.map((c) => [c.id, c.name] as const),
      ...mobileData.subscribers.map((s) => [s.id, `${contactName(s.contactId)} · ${mobileData.maskMsisdn(s.msisdn)}`] as const),
      ...movieData.shows.map((s) => [s.id, `${movieData.showLabel(s)} (${s.id})`] as const),
    ]),
    places: utilityData.places.map((p) => ({ id: p.id, label: `${p.name} · ${p.address}` })),
    subscribers: mobileData.subscribers.map((s) => ({
      id: s.id, contactId: s.contactId, carrierId: s.carrierId,
      label: `${contactName(s.contactId)}: ${mobileData.findCarrier(s.carrierId)?.name ?? s.carrierId}, số ${mobileData.maskMsisdn(s.msisdn)}`,
    })),
    cities: busData.cities.map((c) => ({ id: c.name, label: c.name })),
    operators: busData.operators.map((o) => ({ id: o.id, label: o.name })),
    movies: movieData.movies.map((m) => ({ id: m.id, label: m.name })),
    cinemas: movieData.cinemas.map((c) => ({ id: c.id, label: c.name })),
    presets: { bus: BUS_PRESETS, movie: MOVIE_PRESETS, electricity: UTILITY_PRESETS, water: UTILITY_PRESETS, mobile_data: DATA_PRESETS },
  };
}
