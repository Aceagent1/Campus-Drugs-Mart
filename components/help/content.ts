/**
 * Help content for /help (owner: A14 DEMO+HELP).
 *
 * Pure data, no imports from server-only modules, so HelpScreen can render
 * it on the client. Every `href` is a real route that exists today
 * (verified against the app page routes); keep them in sync when routes move.
 * Wording follows docs/counter/OWNER-GUIDE.md and CASHIER-GUIDE.md.
 */

export type HelpRoleId = "owner" | "cashier" | "rider";

export interface HelpSection {
  id: string;
  title: string;
  /** Short, plain steps. One idea per line. */
  steps: string[];
  /** Real route this section is about. */
  href: string;
  linkLabel: string;
}

export interface HelpRole {
  id: HelpRoleId;
  label: string;
  intro: string;
  sections: HelpSection[];
}

export const HELP_ROLES: readonly HelpRole[] = [
  {
    id: "owner",
    label: "Owner",
    intro: "Set up the shop, keep stock right, check the numbers, approve buying.",
    sections: [
      {
        id: "owner-setup",
        title: "Get set up",
        steps: [
          "Sign in at the hub with your phone number and password.",
          "Shop admin (/hub/admin) needs a second TOTP step-up. A hub sign-in alone is not enough.",
          "Stock, counter and reports need the counter turned on.",
          "Do a practice run in the demo first. Demo data never touches the real shop.",
        ],
        href: "/hub",
        linkLabel: "Open the hub",
      },
      {
        id: "owner-items",
        title: "Items and import",
        steps: [
          "Storefront products become counter items with name, image and MRP only.",
          "Barcode, GST rate, HSN and cost stay blank until you fill them. Nothing is invented.",
          "Imported items start with 50 units marked Unverified.",
          "Use bulk product tools for many items at once.",
        ],
        href: "/inventory/products",
        linkLabel: "Open products",
      },
      {
        id: "owner-stock-count",
        title: "Verify stock with a count",
        steps: [
          "Open inventory, pick the item, run a stock count.",
          "Type the real quantity on the shelf. The difference is posted as a count movement.",
          "A count clears the Unverified mark for that item.",
          "Count with the shop closed, or the shelf locked.",
        ],
        href: "/inventory",
        linkLabel: "Open items and stock",
      },
      {
        id: "owner-reports",
        title: "Reports",
        steps: [
          "Check the dashboard KPIs for a quick overview.",
          "Open reports for sales, GST, cash, stock value and expiry.",
          "Close the cash drawer at day end and check the variance.",
        ],
        href: "/inventory/reports",
        linkLabel: "Open reports",
      },
      {
        id: "owner-reorder",
        title: "Approve a reorder",
        steps: [
          "Open the buy list. Suggestions are ranked by how fast items sell.",
          "Read the reason on each line. Nothing is ordered automatically.",
          "Approve or edit each line. Only then is a purchase order drafted.",
        ],
        href: "/inventory/reorder",
        linkLabel: "Open the buy list",
      },
      {
        id: "owner-team",
        title: "Team and PINs",
        steps: [
          "Add cashiers and managers in team setup.",
          "Each person gets their own PIN. Never share a PIN.",
          "Five wrong PINs lock that person for 5 minutes.",
          "Shop settings and remembered devices live in settings.",
        ],
        href: "/team",
        linkLabel: "Open team setup",
      },
    ],
  },
  {
    id: "cashier",
    label: "Cashier",
    intro: "Sign in, scan, bill, hold, and hand returns to the manager.",
    sections: [
      {
        id: "cashier-sign-in",
        title: "Sign in",
        steps: [
          "Enter Device ID, Cashier ID and your PIN (4 to 6 digits).",
          "Use your own device ID. Do not sign in on another counter.",
          "Five wrong PINs lock you out for 5 minutes. Call the manager.",
        ],
        href: "/counter",
        linkLabel: "Open the counter",
      },
      {
        id: "cashier-sell",
        title: "Sell: scan, search, pay",
        steps: [
          "Scan the barcode, or type it and press Enter. One scan adds one unit.",
          "No scanner? Type the item name, then tap the search result.",
          "Use + and − for quantity. Use × to remove a wrong line.",
          "Type the cash received. Check the change, then complete the sale (F4).",
        ],
        href: "/counter",
        linkLabel: "Open the counter",
      },
      {
        id: "cashier-hold",
        title: "Hold a bill",
        steps: [
          "Customer stepped away? Press Hold (F2) to park the bill.",
          "Serve the next customer. Nothing is lost.",
          "Tap the held bill below the cart to bring it back.",
          "Held bills stay on this device only.",
        ],
        href: "/counter",
        linkLabel: "Open the counter",
      },
      {
        id: "cashier-return",
        title: "Returns: call the manager",
        steps: [
          "A cashier cannot take a return, void a bill, or give a discount.",
          "Call the manager or owner. They process the return as a credit note.",
          "The original bill is never edited. Stock goes back on the shelf count.",
        ],
        href: "/counter",
        linkLabel: "Open the counter",
      },
      {
        id: "cashier-cash-close",
        title: "Cash close",
        steps: [
          "A cash bill needs an open drawer session. If missing, ask the manager.",
          "Give change from the drawer only, never from your pocket.",
          "At shift end, stay while the manager counts and closes the drawer.",
          "Never leave the drawer open between customers.",
        ],
        href: "/hub",
        linkLabel: "Open the hub",
      },
      {
        id: "cashier-offline",
        title: "Offline",
        steps: [
          "Internet down? Keep billing. Sales save on this device.",
          "The header shows Offline and how many sales wait to sync.",
          "When the internet returns, sync starts on its own.",
          "Do not close the browser or clear site data while sales wait.",
        ],
        href: "/counter",
        linkLabel: "Open the counter",
      },
    ],
  },
  {
    id: "rider",
    label: "Rider",
    intro: "Pick up the order, deliver it, confirm with OTP, collect cash if due.",
    sections: [
      {
        id: "rider-board",
        title: "Delivery board",
        steps: [
          "Sign in as staff, then open the delivery board.",
          "Your orders show the customer, hostel, items and amount.",
          "Tap an order to claim it, then mark packing and out for delivery.",
          "Late orders are marked. Deliver late orders first.",
        ],
        href: "/hub/delivery",
        linkLabel: "Open the delivery board",
      },
      {
        id: "rider-otp",
        title: "OTP handover",
        steps: [
          "At the door, ask the customer for the OTP on their order.",
          "Mark arrived, enter the OTP, then mark delivered.",
          "Never mark delivered before the OTP matches.",
          "Wrong OTP? Call the shop. Do not guess.",
        ],
        href: "/hub/delivery",
        linkLabel: "Open the delivery board",
      },
      {
        id: "rider-cash",
        title: "Cash",
        steps: [
          "Check the card before you leave: Paid online, or Cash due.",
          "Cash due shows the exact amount to collect.",
          "Paid online means no cash to take.",
          "Hand the cash in at the shop at the end of the trip.",
        ],
        href: "/hub/delivery",
        linkLabel: "Open the delivery board",
      },
    ],
  },
];
