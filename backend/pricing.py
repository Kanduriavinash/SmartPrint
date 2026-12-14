from __future__ import annotations

import math
from typing import Any


def resolve_effective_pricing(base_pricing: dict[str, Any], machine_override: dict[str, Any] | None = None) -> dict[str, Any]:
    override = machine_override or {}
    effective = {
        "bw_single": float(override.get("bw_single", base_pricing.get("bw_single", 2.0))),
        "bw_duplex": float(override.get("bw_duplex", base_pricing.get("bw_duplex", 3.0))),
        "color_single": float(override.get("color_single", base_pricing.get("color_single", 10.0))),
        "color_duplex": float(override.get("color_duplex", base_pricing.get("color_duplex", 16.0))),
        "size_multipliers": dict(base_pricing.get("size_multipliers", {"A4": 1.0})),
        "bulk_discounts": list(base_pricing.get("bulk_discounts", [])),
        "currency_symbol": base_pricing.get("currency_symbol", "₹"),
    }
    if isinstance(override.get("size_multipliers"), dict):
        effective["size_multipliers"].update(override["size_multipliers"])
    return effective


def calculate_job_price(
    *,
    selected_pages: int,
    color_mode: str,
    sides: str,
    paper_size: str,
    pages_per_sheet: int,
    copies: int,
    addons: list[dict[str, Any]],
    base_pricing: dict[str, Any],
    machine_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Authoritative server-side pricing calculation.

    Billing model matches real Xerox shops:
    - First group source pages by pages_per_sheet (N-up) into logical page faces.
    - If duplex (double-sided):
        - Each pair of logical faces forms 1 duplex physical sheet billed at *_duplex rate.
        - A trailing lone odd face is billed at *_single rate so pricing stays fair!
    - If single-sided:
        - Each logical face is 1 physical sheet billed at *_single rate.
    - Multiply by paper size multiplier (e.g. Legal 1.25x, A3 2.0x) and copies.
    - Apply highest qualifying bulk discount tier on total physical sheets (print subtotal only).
    - Add finishing add-ons (per_job or per_copy).
    """
    selected_pages = max(1, int(selected_pages))
    pages_per_sheet = pages_per_sheet if pages_per_sheet in (1, 2, 4) else 1
    copies = max(1, int(copies))
    is_duplex = sides in ("duplex_long", "duplex_short")
    is_color = color_mode == "color"

    pricing = resolve_effective_pricing(base_pricing, machine_override)
    size_mult = float(pricing["size_multipliers"].get(paper_size, 1.0))

    logical_faces = math.ceil(selected_pages / pages_per_sheet)

    single_rate = pricing["color_single"] if is_color else pricing["bw_single"]
    duplex_rate = pricing["color_duplex"] if is_color else pricing["bw_duplex"]

    if is_duplex:
        full_duplex_sheets = logical_faces // 2
        remainder_single_sheets = logical_faces % 2
        physical_sheets_per_copy = full_duplex_sheets + remainder_single_sheets
        print_cost_per_copy = (full_duplex_sheets * duplex_rate + remainder_single_sheets * single_rate) * size_mult
    else:
        full_duplex_sheets = 0
        remainder_single_sheets = logical_faces
        physical_sheets_per_copy = logical_faces
        print_cost_per_copy = logical_faces * single_rate * size_mult

    total_physical_sheets = physical_sheets_per_copy * copies
    subtotal_print = round(print_cost_per_copy * copies, 2)

    discount_percent = 0.0
    tiers = sorted(
        pricing.get("bulk_discounts", []),
        key=lambda t: int(t.get("min_sheets", 0)),
        reverse=True,
    )
    for tier in tiers:
        min_sheets = int(tier.get("min_sheets", 0))
        pct = float(tier.get("percent", 0))
        if min_sheets > 0 and pct > 0 and total_physical_sheets >= min_sheets:
            discount_percent = pct
            break

    discount_amount = round(subtotal_print * (discount_percent / 100.0), 2)

    addons_snapshot = []
    addons_total = 0.0
    for addon in addons:
        price = float(addon["price"])
        qty = copies if addon.get("pricing_type") == "per_copy" else 1
        line_total = round(price * qty, 2)
        addons_total += line_total
        addons_snapshot.append(
            {
                "id": addon["id"],
                "name": addon["name"],
                "pricing_type": addon["pricing_type"],
                "unit_price": price,
                "quantity": qty,
                "line_total": line_total,
            }
        )
    addons_total = round(addons_total, 2)
    total_price = round(max(0.0, subtotal_print - discount_amount + addons_total), 2)

    return {
        "selected_pages": selected_pages,
        "logical_sheets_per_copy": logical_faces,
        "physical_sheets_per_copy": physical_sheets_per_copy,
        "total_physical_sheets": total_physical_sheets,
        "full_duplex_sheets_per_copy": full_duplex_sheets,
        "single_sheets_per_copy": remainder_single_sheets,
        "single_rate": single_rate,
        "duplex_rate": duplex_rate,
        "size_multiplier": size_mult,
        "subtotal_print": subtotal_print,
        "discount_percent": discount_percent,
        "discount_amount": discount_amount,
        "addons_snapshot": addons_snapshot,
        "addons_total": addons_total,
        "total_price": total_price,
        "currency_symbol": pricing["currency_symbol"],
        "breakdown": {
            "color_mode": color_mode,
            "sides": sides,
            "paper_size": paper_size,
            "pages_per_sheet": pages_per_sheet,
            "copies": copies,
            "rate_applied": duplex_rate if is_duplex else single_rate,
            "single_rate": single_rate,
            "duplex_rate": duplex_rate,
            "size_multiplier": size_mult,
            "full_duplex_sheets_per_copy": full_duplex_sheets,
            "single_sheets_per_copy": remainder_single_sheets,
            "print_cost_per_copy": round(print_cost_per_copy, 2),
            "subtotal_print": subtotal_print,
            "discount_percent": discount_percent,
            "discount_amount": discount_amount,
            "addons_total": addons_total,
            "total_price": total_price,
        },
    }
