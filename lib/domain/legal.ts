/**
 * Plain-language policy copy for the customer storefront.
 *
 * These pages describe the shop as it actually runs: payment at handover,
 * campus hostel delivery, pharmacist review for prescription medicines, no
 * customer login, no analytics and no advertising. Optional details (pharmacist,
 * drug licence, grievance officer, retention label) arrive from
 * lib/domain/shop-details.ts; most unconfigured details are omitted, never
 * replaced with a bracketed field. The four registration numbers covered by
 * getLicenceStatusSection (drug licence, pharmacist registration, FSSAI,
 * GSTIN) are shown as "To be updated" until the owner fills them in — in
 * Admin -> Settings (DB wins) or via the SHOP_* env fallback.
 *
 * Tests import these factories so a required topic cannot silently disappear.
 */
import { deliveryWindowLabel, resolveDeliveryWindow } from "./delivery-window";

export interface LegalShopInfo {
  shopName?: string;
  legalName?: string;
  address?: string;
  phone?: string;
  whatsapp?: string;
  pharmacistName?: string;
  pharmacistRegistrationNumber?: string;
  pharmacistContact?: string;
  drugLicenceNumber?: string;
  drugLicenceNumber2?: string;
  fssaiNumber?: string;
  gstin?: string;
  shopsEstablishmentNumber?: string;
  grievanceOfficer?: string;
  grievancePhone?: string;
  grievanceEmail?: string;
  retentionPeriod?: string;
  /** Settings.hoursLabel when the page supplies it; blank means use the fallback. */
  hoursLabel?: string;
  /** Real delivery-window hours from Settings, used to derive the hours label. */
  deliveryStartHour?: number | null;
  deliveryEndHour?: number | null;
}

export interface LegalDetails {
  shopName: string;
  legalName: string;
  address: string;
  phone: string;
  whatsapp: string;
  pharmacistName: string;
  pharmacistRegistrationNumber: string;
  pharmacistContact: string;
  drugLicenceNumber: string;
  drugLicenceNumber2: string;
  fssaiNumber: string;
  gstin: string;
  shopsEstablishmentNumber: string;
  grievanceOfficer: string;
  grievancePhone: string;
  grievanceEmail: string;
  retentionPeriod: string;
  hoursLabel: string;
}

export interface LegalLink {
  label: string;
  href: string;
}

export interface LegalSection {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
  links?: LegalLink[];
}

export interface LegalDetailRow {
  label: string;
  value: string;
  href?: string;
}

export const LEGAL_LAST_UPDATED = "11 December 2026";

/** Used verbatim at the top of the no-refund page. */
export const LEGAL_NO_REFUND_STATEMENT =
  "No refunds. No cancellations once an order is placed.";

/** Shown for a registration number the owner has not filled in yet. */
export const LEGAL_TO_BE_UPDATED = "To be updated";

/**
 * Delivery-window label used when Settings.hoursLabel is blank or still holds
 * the legacy around-the-clock value. Derived from the real delivery window
 * (lib/domain/delivery-window.ts); the constant is the default-window form.
 */
export const LEGAL_FALLBACK_HOURS_LABEL = "8 PM-6 AM IST";

const LEGACY_AROUND_THE_CLOCK = /^open\s+24\s*\/\s*7$/i;

/** Compact derived label, e.g. "8 PM – 6 AM" for the default 20:00-06:00 window. */
function derivedHoursLabel(info: Pick<LegalShopInfo, "deliveryStartHour" | "deliveryEndHour">): string {
  return deliveryWindowLabel(resolveDeliveryWindow(info)).replace(/:00 /g, " ");
}

/**
 * Resolve the hours label to display: the owner's Settings.hoursLabel when it
 * is a real label, otherwise the label derived from the delivery window, so a
 * legacy around-the-clock value can never contradict the real window. A
 * leading "Delivery" (as produced by the mock adapter and the seed) is
 * dropped so sentences read naturally.
 */
export function getLegalHoursLabel(
  info: Pick<LegalShopInfo, "hoursLabel" | "deliveryStartHour" | "deliveryEndHour">,
): string {
  const raw = (info.hoursLabel ?? "").trim();
  if (!raw || LEGACY_AROUND_THE_CLOCK.test(raw)) return derivedHoursLabel(info);
  return raw.replace(/^delivery\s+/i, "").trim() || derivedHoursLabel(info);
}

/** Append " IST" to a resolved label that does not already name a timezone. */
function hoursWithIst(label: string): string {
  return /\bIST\b|Asia\/Kolkata/i.test(label) ? label : `${label} IST`;
}

function text(value?: string | null): string {
  return (value ?? "").trim();
}

function joinParts(parts: Array<string | undefined>): string {
  return parts.map((part) => text(part)).filter(Boolean).join(" · ");
}

/** Build a wa.me link, adding India's +91 to a 10-digit mobile number. */
export function whatsappHref(raw: string, message?: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  const international = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${international}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
}

function telHref(value: string): string {
  return `tel:${value.replace(/[^\d+]/g, "")}`;
}

/** Resolve visible details. Empty values stay empty so the UI can hide them. */
export function resolveLegalDetails(info: LegalShopInfo): LegalDetails {
  return {
    shopName: text(info.shopName),
    legalName: text(info.legalName),
    address: text(info.address),
    phone: text(info.phone),
    whatsapp: text(info.whatsapp),
    pharmacistName: text(info.pharmacistName),
    pharmacistRegistrationNumber: text(info.pharmacistRegistrationNumber),
    pharmacistContact: text(info.pharmacistContact),
    drugLicenceNumber: text(info.drugLicenceNumber),
    drugLicenceNumber2: text(info.drugLicenceNumber2),
    fssaiNumber: text(info.fssaiNumber),
    gstin: text(info.gstin),
    shopsEstablishmentNumber: text(info.shopsEstablishmentNumber),
    grievanceOfficer: text(info.grievanceOfficer),
    grievancePhone: text(info.grievancePhone),
    grievanceEmail: text(info.grievanceEmail),
    retentionPeriod: text(info.retentionPeriod),
    hoursLabel: getLegalHoursLabel(info),
  };
}

/** "phone 98765 43210 or WhatsApp 98765 43210", omitting missing channels. */
function contactChannels(details: LegalDetails): string {
  const phone = details.phone;
  const whatsapp = details.whatsapp;
  if (phone && whatsapp) {
    const sameNumber = phone.replace(/\D/g, "") === whatsapp.replace(/\D/g, "");
    return sameNumber
      ? `phone or WhatsApp on ${phone}`
      : `phone ${phone} or WhatsApp ${whatsapp}`;
  }
  if (phone) return `phone ${phone}`;
  if (whatsapp) return `WhatsApp ${whatsapp}`;
  return "";
}

function contactSentence(details: LegalDetails): string {
  const channels = contactChannels(details);
  return channels
    ? `Contact the shop by ${channels}.`
    : "Contact the shop from Settings and privacy.";
}

function grievanceLine(details: LegalDetails): string {
  return joinParts([
    details.grievanceOfficer,
    details.grievancePhone ? `phone ${details.grievancePhone}` : "",
    details.grievanceEmail ? `email ${details.grievanceEmail}` : "",
  ]);
}

/** Contact rows shared by all three policy pages. Empty rows are never added. */
export function getLegalDetailRows(info: LegalShopInfo): LegalDetailRow[] {
  const details = resolveLegalDetails(info);
  const rows: LegalDetailRow[] = [];

  if (details.shopName) rows.push({ label: "Shop", value: details.shopName });
  if (details.legalName) rows.push({ label: "Legal name", value: details.legalName });
  if (details.address) rows.push({ label: "Address", value: details.address });
  if (details.phone) {
    rows.push({ label: "Phone", value: details.phone, href: telHref(details.phone) });
  }
  if (details.whatsapp) {
    rows.push({
      label: "WhatsApp",
      value: details.whatsapp,
      href: whatsappHref(details.whatsapp) ?? undefined,
    });
  }
  if (details.pharmacistName) {
    rows.push({ label: "Pharmacist", value: details.pharmacistName });
  }
  if (details.pharmacistRegistrationNumber) {
    rows.push({
      label: "Pharmacist registration number",
      value: details.pharmacistRegistrationNumber,
    });
  }
  if (details.pharmacistContact) {
    rows.push({
      label: "Pharmacist contact",
      value: details.pharmacistContact,
      href: telHref(details.pharmacistContact),
    });
  }
  if (details.drugLicenceNumber) {
    rows.push({ label: "Drug licence", value: details.drugLicenceNumber });
  }
  if (details.drugLicenceNumber2) {
    rows.push({ label: "Drug licence (2)", value: details.drugLicenceNumber2 });
  }
  if (details.fssaiNumber) {
    rows.push({ label: "FSSAI number", value: details.fssaiNumber });
  }
  if (details.gstin) {
    rows.push({ label: "GSTIN", value: details.gstin });
  }
  if (details.shopsEstablishmentNumber) {
    rows.push({
      label: "Shops & Establishment number",
      value: details.shopsEstablishmentNumber,
    });
  }
  if (details.grievanceOfficer) {
    rows.push({ label: "Grievance officer", value: details.grievanceOfficer });
  }
  if (details.grievancePhone) {
    rows.push({
      label: "Grievance phone",
      value: details.grievancePhone,
      href: telHref(details.grievancePhone),
    });
  }
  if (details.grievanceEmail) {
    rows.push({
      label: "Grievance email",
      value: details.grievanceEmail,
      href: `mailto:${details.grievanceEmail}`,
    });
  }
  if (details.retentionPeriod) {
    rows.push({ label: "Records kept for", value: details.retentionPeriod });
  }

  return rows;
}

export const PRIVACY_SUMMARY = [
  "No customer login, no analytics and no ad trackers.",
  "We collect what an order needs: contact details, hostel, notes, order data and a prescription only when required.",
  "Shop staff, the delivery person and the pharmacist see only what their job needs.",
  "Device data lives in your browser; clear it any time in Settings and privacy.",
  "Server records follow the shop's retention period; ask us for deletion.",
] as const;

export const TERMS_SUMMARY = [
  "Pay at checkout, with delivery to hostels B1-B4 and G1-G3.",
  "Delivery runs only during the delivery window shown in the shop; orders outside the window can be placed again when it reopens.",
  "A pharmacist checks prescription medicines before dispatch.",
  "Prices and stock can change; the checkout price is the price for that order.",
  "Fake or abusive orders can be refused and the phone number blocked.",
  "Governing law is India. A lawyer must confirm the final wording.",
] as const;

export const REFUND_SUMMARY = [
  "Check every item at the door before you pay.",
  "No refunds and no cancellations once an order is placed.",
  "Something wrong before payment? The delivery person can replace it or remove it from the bill.",
  "Medicines and personal-care items cannot be returned after handover and payment.",
  "If the shop cancels, you pay nothing.",
  "No online refunds, because there are no online payments.",
] as const;

export function getPrivacySections(info: LegalShopInfo): LegalSection[] {
  const details = resolveLegalDetails(info);
  const contact = contactSentence(details);
  const grievance = grievanceLine(details);

  return [
    {
      id: "what-we-collect",
      title: "What we collect, and why",
      paragraphs: [
        "We keep this list short because we only want the details an order actually needs:",
      ],
      bullets: [
        "Your name, mobile number and hostel: so the delivery person can call you, find the right hostel and hand over the order at the gate.",
        "Order notes: anything you choose to tell us for the handoff, such as “call when you reach the gate”. Please do not put medical details, passwords or delivery codes in notes.",
        "Your order and tracking data: items, quantities, prices, the amount to pay, order status, timestamps, the order reference and a private tracking link.",
        "A prescription upload, only when your order includes a prescription medicine: so the pharmacist can check it before dispensing.",
        "A push subscription (the browser endpoint and keys) only if you tap to turn on order alerts: so your browser can show the notification. You can turn alerts off at any time.",
        "Staff location only while a delivery person is on an active delivery and chooses to share it: so you can see how close the order is. The customer site never asks for your location.",
        "Device-local data in your browser: your saved name and phone profile, cart, order list, favourites, recent views and searches, referral code and referral token, theme and announcement choices, the install-prompt dismissal note, the checkout retry key and the offline shell cache. This stays on your device.",
        "An admin/staff session cookie only for the shop owner and delivery staff who sign in: to keep their console secure. There is no customer login, customer account or customer cookie.",
      ],
    },
    {
      id: "why-we-need-it",
      title: "Why we need it",
      paragraphs: [
        "We use these details for one purpose: to run your order. That means taking, packing, checking and delivering it; collecting payment at the door; answering support questions; investigating failed, duplicate or incorrect orders; preventing fake or abusive orders; and keeping the tax and pharmacy records the law requires.",
        "If you opt in to order alerts, we use your push subscription only for updates about your orders. We do not send marketing offers through it, build advertising profiles from this information, or sell it.",
      ],
    },
    {
      id: "who-can-see-it",
      title: "Who can see it",
      paragraphs: [
        "Shop staff and the owner/admin can see the order and contact details they need to pack it and answer your questions. The delivery person sees your name, phone, hostel, handoff notes and the amount to pay; they do not receive your prescription. The pharmacist sees a prescription image when one is required, and authorised admin staff can see it only for prescription review.",
        "Your browser's push service carries an alert only if you opted in. We do not sell or rent customer data. We share it only with the people and services needed to run your order, or where the law requires it.",
      ],
    },
    {
      id: "retention",
      title: "How long we keep it",
      paragraphs: [
        "Server-side order, payment, tax and prescription records are kept for the shop's retention period so we can meet tax, pharmacy and clinical-record rules. Routine clean-up removes older order records after that period. Uploaded prescription files are stored separately, so ask us if you need a specific image removed.",
        details.retentionPeriod
          ? `Retention period: ${details.retentionPeriod}.`
          : "By default, server-side order and prescription records (including uploaded prescription files) are kept for up to 8 years before routine clean-up removes them. Ask us using the contact block if you need the current retention period.",
        "Clearing this browser removes only the data on your device. It does not delete the order records kept on the shop's server.",
        "When you ask us to delete server-side personal data, we remove what we can and explain what must be kept. We do not promise instant deletion of every copy, because some records must be retained for tax, pharmacy or clinical reasons.",
      ],
    },
    {
      id: "device-data",
      title: "What stays on your device",
      paragraphs: [
        "There is no customer login or account. Your saved name and phone, cart, order list, favourites, recent activity, referral tokens, theme and install choices live in this browser. The customer storefront does not use IndexedDB on your browser.",
        "The referral token is a signed proof that this browser placed an order, so the guest Campus Coins wallet can be shown. It contains the order phone and a 90-day expiry. Like the rest of this browser data, it is readable by any script on this site or anyone using this browser profile, and it is not encrypted.",
      ],
      links: [
        { label: "Open Settings and privacy", href: "/settings/privacy" },
        { label: "See the full device-storage audit", href: "/settings/privacy#device-data" },
      ],
    },
    {
      id: "deletion-and-grievances",
      title: "Deletion requests and grievances",
      paragraphs: [
        "To ask us to delete server-side personal data, contact the shop with the name and phone used for the order. We will acknowledge the request, explain what can be deleted and what must be kept for tax or clinical records, and handle it within a reasonable time.",
        "You can clear device data instantly with the button in Settings and privacy. Server deletion is a manual request because order and pharmacy records have retention rules.",
        grievance
          ? `Privacy grievance contact: ${grievance}.`
          : "If you are unhappy with how we handled a request, ask for the shop owner or manager.",
      ],
      links: [{ label: "Read the device-storage note", href: "/settings/privacy#device-data" }],
    },
    {
      id: "cookies-and-trackers",
      title: "Cookies, analytics and advertising",
      paragraphs: [
        "There is no customer login and no customer cookie. The only cookie in this customer browser is cdm_session, a signed HttpOnly session for the shop owner and delivery staff. It expires after 12 hours and contains no customer data. The shop's counter billing devices, which customers do not use, have a separate signed cookie (cdm_counter_session) that also contains no customer data.",
        "The app has no analytics, advertising, tracking pixels or third-party trackers. If analytics or advertising is ever added, the shop must add a consent banner first and make it opt-in; it must never receive names, phone numbers, hostels, order notes or prescriptions.",
      ],
    },
    {
      id: "changes",
      title: "Changes to this policy",
      paragraphs: [
        "We may update this policy as the shop changes. The date at the top always shows the latest version. If a change matters, we will post a notice in the shop.",
      ],
    },
    {
      id: "contact",
      title: "Talk to us",
      paragraphs: [
        `${contact} We are happy to explain anything on this page before you order.`,
      ],
      links: [
        { label: "Delivery information", href: "/delivery-information" },
        { label: "Prescription uploads", href: "/prescription" },
      ],
    },
  ];
}

export function getTermsSections(info: LegalShopInfo): LegalSection[] {
  const details = resolveLegalDetails(info);
  const contact = contactSentence(details);
  const place = details.address ? ` at ${details.address}` : "";
  const who = details.shopName || "This shop";

  const whoParagraphs = [
    `${who} is a campus chemist and daily-needs shop${place}. We deliver to students and staff on campus, and every order is checked by the shop before it leaves.`,
  ];
  if (details.legalName) {
    whoParagraphs.push(`Operated by ${details.legalName}.`);
  }
  if (details.pharmacistName && details.pharmacistContact) {
    whoParagraphs.push(
      `The pharmacist responsible for medicines is ${details.pharmacistName}, contactable on ${details.pharmacistContact}.`,
    );
  } else if (details.pharmacistName) {
    whoParagraphs.push(
      `The pharmacist responsible for medicines is ${details.pharmacistName}.`,
    );
  } else if (details.pharmacistContact) {
    whoParagraphs.push(
      `The pharmacist responsible for medicines can be reached on ${details.pharmacistContact}.`,
    );
  }
  if (details.pharmacistRegistrationNumber) {
    whoParagraphs.push(
      `Pharmacist registration number: ${details.pharmacistRegistrationNumber}.`,
    );
  }
  if (details.drugLicenceNumber && details.drugLicenceNumber2) {
    whoParagraphs.push(
      `Drug licence numbers: ${details.drugLicenceNumber}, ${details.drugLicenceNumber2}.`,
    );
  } else if (details.drugLicenceNumber) {
    whoParagraphs.push(`Drug licence number: ${details.drugLicenceNumber}.`);
  } else if (details.drugLicenceNumber2) {
    whoParagraphs.push(`Drug licence number: ${details.drugLicenceNumber2}.`);
  }
  if (details.grievanceOfficer || details.grievancePhone || details.grievanceEmail) {
    whoParagraphs.push(
      `Privacy and service grievances: ${grievanceLine(details)}.`,
    );
  }

  return [
    {
      id: "who-we-are",
      title: "Who we are",
      paragraphs: whoParagraphs,
    },
    {
      id: "where-we-deliver",
      title: "Where we deliver",
      paragraphs: [
        "We deliver only to the campus hostels B1-B4 and G1-G3. B1-B4 are the boys' hostels and G1-G3 are the girls' hostels. If your hostel is not on that list, please do not place an order - we cannot deliver outside it.",
        "At checkout, choose the handoff your hostel offers. Boys' hostels B1-B4 offer room delivery where it is enabled for that hostel; girls' hostels G1-G3 are gate handover. Please be reachable on the mobile number you give us.",
      ],
    },
    {
      id: "delivery-hours",
      title: "When we deliver",
      paragraphs: [
        `Delivery hours: ${hoursWithIst(details.hoursLabel)}. You can browse and build your cart outside the delivery window, but the shop does not accept an order outside the window. Your cart is saved, and you can place the order again when the window reopens.`,
        "Weather, safety, stock and prescription checks can delay a delivery. If something changes, we will call the phone number on the order.",
      ],
      links: [{ label: "Delivery information", href: "/delivery-information" }],
    },
    {
      id: "cash-on-delivery",
      title: "Payment",
      paragraphs: [
        "You pay at checkout; the amount payable is the total shown there. Check the items at the door before handover.",
        "If something is wrong before handover, the delivery person can replace it or remove it from the bill. You pay only for what you keep.",
      ],
      links: [
        { label: "Read the no-refund policy", href: "/refund-cancellation" },
      ],
    },
    {
      id: "prices-and-availability",
      title: "Prices, stock and order acceptance",
      paragraphs: [
        "Prices, availability, offers and stock can change. The price shown at checkout is the price for that order. If an item is unavailable, we may remove it, substitute only with your agreement, or cancel the affected order.",
        "We may also reject or cancel an order for a pricing or listing error, a prescription problem, safety, or suspected abuse. If we cancel, you pay nothing for that order.",
      ],
    },
    {
      id: "prescriptions",
      title: "Prescriptions and pharmacist checks",
      paragraphs: [
        "Prescription medicines need a valid prescription and a pharmacist check before dispatch. Upload a clear photo at checkout. The pharmacist may reject an order if the prescription is unclear, expired, incomplete or does not match the medicine.",
        "We cannot provide emergency care, and a delivery is not a substitute for seeing a doctor.",
      ],
      links: [{ label: "Prescription uploads", href: "/prescription" }],
    },
    {
      id: "delivery-code",
      title: "Delivery code (OTP)",
      paragraphs: [
        "Some orders use a 4-digit delivery code. When the shop has this switched on, we send the code by SMS to the mobile number on the order. Share it only with the delivery person at handover, and never put it in order notes or send it to someone else.",
        "The code confirms handover. It is not a payment and it does not replace the amount to pay.",
      ],
    },
    {
      id: "fair-use",
      title: "Fake, prank and abusive orders",
      paragraphs: [
        "We may cancel an order or block a phone number if we see fake orders, prank orders, repeated refusals, abusive behaviour, or an attempt to misuse prescriptions or offers.",
        "Serious abuse may be reported to the campus authorities or the police.",
      ],
    },
    {
      id: "health-information",
      title: "Health information is not medical advice",
      paragraphs: [
        "Product pages, labels and shop messages are general information, not medical advice. They cannot replace a pharmacist's or doctor's assessment.",
        "For symptoms, dosage, allergies, interactions or an emergency, speak to the pharmacist or a doctor. In an emergency, go to the nearest hospital instead of waiting for a delivery.",
      ],
    },
    {
      id: "changes",
      title: "Changes to these terms",
      paragraphs: [
        "We may update these terms from time to time. The date at the top shows the latest version. If a change is significant, we will post a notice in the shop.",
        "Continuing to order after an update means you accept the updated terms.",
      ],
    },
    {
      id: "governing-law",
      title: "Governing law and legal review",
      paragraphs: [
        "These terms are governed by the laws of India. A lawyer must review and confirm the final wording before the shop relies on this page as its final legal terms.",
        "Nothing on this page limits any right you have under Indian consumer law.",
      ],
    },
    {
      id: "contact",
      title: "Talk to us",
      paragraphs: [
        `${contact} For privacy requests, use the deletion route in the privacy policy.`,
      ],
      links: [
        { label: "Privacy policy", href: "/privacy" },
        { label: "No refund & no cancellation", href: "/refund-cancellation" },
        { label: "Delivery information", href: "/delivery-information" },
        { label: "Prescription uploads", href: "/prescription" },
      ],
    },
  ];
}

export function getRefundSections(info: LegalShopInfo): LegalSection[] {
  const details = resolveLegalDetails(info);
  const contact = contactSentence(details);

  return [
    {
      id: "the-rule",
      title: "The rule",
      paragraphs: [
        LEGAL_NO_REFUND_STATEMENT,
        "We know that is strict. It keeps a small campus shop simple: you check the order at the door, and you only pay for what is right.",
      ],
    },
    {
      id: "check-before-you-pay",
      title: "Check at the door, then pay",
      paragraphs: [
        "You pay when your order arrives. Before you pay, check the items, the quantity, the packaging and the expiry date.",
        "If something is wrong before payment, the delivery person can replace it or remove it from the bill. You pay only for what you keep.",
      ],
    },
    {
      id: "no-cancellations",
      title: "No cancellations once an order is placed",
      paragraphs: [
        "Once you place an order, it goes to the shop for packing and cannot be cancelled. Please order only what you want.",
        "If you spot a problem at the door, use the check-before-you-pay step above instead of relying on a cancellation.",
      ],
    },
    {
      id: "medicines-and-personal-care",
      title: "Medicines and personal-care items",
      paragraphs: [
        "Medicines and personal-care items cannot be returned once they have been handed over and paid for, for safety and hygiene.",
        "Check the seal, name, strength, quantity and expiry before you pay. If something is wrong, ask the delivery person to replace it or remove it from the bill while you are still at the door.",
      ],
    },
    {
      id: "shop-cancellations",
      title: "If the shop cancels",
      paragraphs: [
        "Sometimes the shop may cancel an order because of stock, a prescription issue, a pricing error, safety or suspected abuse. If the shop cancels, you pay nothing.",
        "No payment is collected for an order the shop cancels before handover.",
      ],
    },
    {
      id: "no-online-refunds",
      title: "No online refunds",
      paragraphs: [
        "Because there are no online payments, there are no online refunds, gateway reversals, card refunds, UPI refunds or wallet credits. There is no online refund path in the app.",
        "This page is about orders placed on this website and paid for in cash at handover. Items bought at the physical shop counter are handled at the counter under the bill given there; that counter process is separate from this website policy.",
      ],
    },
    {
      id: "after-payment",
      title: "Something wrong after you pay",
      paragraphs: [
        "Medicines and personal-care items cannot be returned after payment. For other items, call the shop the same night with the order reference; we will check the order and delivery record.",
        "Any replacement is at the shop's discretion and is not a refund.",
      ],
    },
    {
      id: "delivery-problems",
      title: "Missing or duplicate deliveries",
      paragraphs: [
        "If an order never arrives, arrives twice, or the amount to pay does not match the bill, call the shop the same night. For a duplicate delivery, do not pay twice.",
        "A delivery is paid only at handover, so an order that never arrives is never charged.",
      ],
    },
    {
      id: "contact",
      title: "Questions before you order",
      paragraphs: [
        `${contact} Ask before ordering if you are unsure whether an item can be replaced at the door.`,
      ],
      links: [
        { label: "Terms of service", href: "/terms" },
        { label: "Privacy policy", href: "/privacy" },
        { label: "Delivery information", href: "/delivery-information" },
        { label: "Prescription uploads", href: "/prescription" },
      ],
    },
  ];
}

/**
 * Registration numbers shown on the Terms and Prescription pages. A real
 * configured value is shown exactly as configured; anything the owner has
 * not filled in yet is shown as "To be updated" — never invented.
 */
export function getLicenceStatusSection(info: LegalShopInfo): LegalSection {
  const details = resolveLegalDetails(info);
  const bullets = [
    `Drug licence number: ${details.drugLicenceNumber || LEGAL_TO_BE_UPDATED}`,
    ...(details.drugLicenceNumber2
      ? [`Drug licence number (2): ${details.drugLicenceNumber2}`]
      : []),
    `Pharmacist registration number: ${details.pharmacistRegistrationNumber || LEGAL_TO_BE_UPDATED}`,
    `FSSAI number: ${details.fssaiNumber || LEGAL_TO_BE_UPDATED}`,
    `GSTIN: ${details.gstin || LEGAL_TO_BE_UPDATED}`,
  ];
  return {
    id: "licences-registrations",
    title: "Licences and registrations",
    paragraphs: [
      "These are the shop's registration details exactly as the shop has filled them in. If a line says To be updated, that number has not been filled in yet. Ask us at the shop if you need a copy before you order.",
    ],
    bullets,
  };
}

export const DELIVERY_SUMMARY = [
  "We deliver only to campus hostels B1-B4 and G1-G3.",
  "Room delivery where your hostel offers it; otherwise hostel gate handover.",
  "Orders are accepted only during the delivery window shown in the shop.",
  "Pay in cash when your order arrives; check every item before you pay.",
  "A delivery code may be texted to you when the shop has it switched on.",
] as const;

export function getDeliverySections(info: LegalShopInfo): LegalSection[] {
  const details = resolveLegalDetails(info);
  const contact = contactSentence(details);

  return [
    {
      id: "where-we-deliver",
      title: "Where we deliver",
      paragraphs: [
        "We deliver only to the campus hostels B1-B4 and G1-G3. B1-B4 are the boys' hostels and G1-G3 are the girls' hostels. If your hostel is not on that list, please do not place an order - we cannot deliver outside it.",
        "At checkout, choose the handoff your hostel offers. Boys' hostels B1-B4 offer room delivery where it is enabled for that hostel; girls' hostels G1-G3 are gate handover. Please be reachable on the mobile number you give us.",
      ],
    },
    {
      id: "when-we-deliver",
      title: "When we deliver",
      paragraphs: [
        `Delivery hours: ${hoursWithIst(details.hoursLabel)}. You can browse and build your cart outside the delivery window, but the shop does not accept an order outside the window. Your cart is saved, and you can place the order again when the window reopens.`,
        "The shop may also pause ordering in the app from time to time. If ordering is paused, the shop shows a notice and ordering resumes when the notice is cleared.",
      ],
      links: [{ label: "Start an order", href: "/checkout" }],
    },
    {
      id: "handover-and-payment",
      title: "Handover and payment",
      paragraphs: [
        "You pay in cash when your order arrives. Check the items, quantity, packaging and expiry date at the door before you pay. If something is wrong before payment, the delivery person can replace it or remove it from the bill, and you pay only for what you keep.",
        "Some orders use a 4-digit delivery code. When the shop has this switched on, the code is sent by SMS to the mobile number on the order and shown on your tracking page once the order is out for delivery. Share it only with the delivery person at handover, and never put it in order notes or send it to someone else.",
      ],
      links: [{ label: "No refund & no cancellation", href: "/refund-cancellation" }],
    },
    {
      id: "tracking-and-delays",
      title: "Tracking and delays",
      paragraphs: [
        "Your order link and the My orders list on this device show the order status as it moves through the shop. The shop may set an estimated time for your order; that estimate is not a guarantee.",
        "Weather, safety, stock and prescription checks can delay a delivery. If something changes, we will call the phone number on the order.",
      ],
      links: [{ label: "My orders on this device", href: "/orders" }],
    },
    {
      id: "if-something-goes-wrong",
      title: "If something goes wrong",
      paragraphs: [
        "Once an order is placed it cannot be cancelled by the customer, so please check your cart before ordering. If something is wrong at the door, use the check-before-you-pay step above. If the shop cancels an order, you pay nothing.",
        "Medicines and personal-care items cannot be returned after handover and payment. Read the full policy before you order if you are unsure.",
      ],
      links: [
        { label: "No refund & no cancellation", href: "/refund-cancellation" },
        { label: "Terms of service", href: "/terms" },
      ],
    },
    {
      id: "contact",
      title: "Talk to us",
      paragraphs: [
        `${contact} We are happy to explain anything on this page before you order.`,
      ],
      links: [
        { label: "Terms of service", href: "/terms" },
        { label: "Prescription uploads", href: "/prescription" },
      ],
    },
  ];
}

export const PRESCRIPTION_SUMMARY = [
  "Prescription medicines need an upload at checkout and a pharmacist check before dispatch.",
  "Upload a clear JPG, PNG or WebP photo, or a PDF, up to 5 MB.",
  "Approved orders move forward; rejected prescriptions come with a reason and the order is not dispatched.",
  "Only the pharmacist and authorised admin staff can see your prescription image.",
  "This shop cannot provide emergency care.",
] as const;

export function getPrescriptionSections(info: LegalShopInfo): LegalSection[] {
  const details = resolveLegalDetails(info);
  const contact = contactSentence(details);

  return [
    {
      id: "when-you-need-one",
      title: "When you need to upload",
      paragraphs: [
        "If your cart contains a prescription medicine, checkout asks you to upload a prescription. The order cannot be placed until a prescription upload is attached to it.",
        "Upload the prescription at checkout for that order. An upload is attached to one order only, so upload a fresh copy for a new order rather than reusing an earlier upload.",
      ],
      links: [{ label: "Go to checkout", href: "/checkout" }],
    },
    {
      id: "what-to-upload",
      title: "What to upload",
      paragraphs: [
        "Upload a clear photo or PDF of a valid prescription that matches the medicine ordered. Accepted files are JPG, PNG or WebP photos and PDFs, up to 5 MB. A blurry, cut-off or unreadable file may be rejected.",
        "Please do not upload anything other than the prescription for your order, and do not put medical details in order notes.",
      ],
    },
    {
      id: "pharmacist-check",
      title: "The pharmacist check",
      paragraphs: [
        "After you place the order, it waits in prescription review while the pharmacist checks that the prescription is clear, valid and matches the medicine. Your tracking page shows this review status.",
        "If the prescription is approved, the order moves forward for packing and delivery. If it is rejected, the order is not dispatched, nothing is charged to you online (there are no online payments), and the reason for rejection is recorded on your order so you can see it. You pay nothing for an order rejected at this stage.",
        "The pharmacist may reject an order if the prescription is unclear, expired, incomplete or does not match the medicine. In that case, please speak to the pharmacist or your doctor before ordering again.",
      ],
    },
    {
      id: "your-prescription-image",
      title: "Who can see your prescription",
      paragraphs: [
        "Your uploaded prescription is stored privately on the shop's server. The pharmacist and authorised admin staff can see it only to review your order. The delivery person does not receive your prescription.",
        "Prescription records are kept with your order records under the retention described in the privacy policy. Clearing this browser does not delete the server copy. Ask us using the contact block if you need a specific image removed.",
      ],
      links: [{ label: "Privacy policy", href: "/privacy" }],
    },
    {
      id: "not-medical-advice",
      title: "Health information is not medical advice",
      paragraphs: [
        "Uploading a prescription is not a consultation. Product pages, labels and shop messages are general information, not medical advice, and cannot replace a pharmacist's or doctor's assessment.",
        "For symptoms, dosage, allergies, interactions or an emergency, speak to the pharmacist or a doctor. In an emergency, go to the nearest hospital instead of waiting for a delivery.",
      ],
    },
    getLicenceStatusSection(info),
    {
      id: "contact",
      title: "Talk to us",
      paragraphs: [
        `${contact} If anything about your prescription is unclear, ask the pharmacist before you order.`,
      ],
      links: [
        { label: "Terms of service", href: "/terms" },
        { label: "Privacy policy", href: "/privacy" },
      ],
    },
  ];
}
