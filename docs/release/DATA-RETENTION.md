# Guest data: retention and erasure (SE-05)

What EaseIt keeps about a guest, for how long, and how a guest's request to see
or erase it is answered. Written for India's Digital Personal Data Protection
Act 2023 (DPDP) and GDPR-style requests from foreign guests. **This is the
product's default, not legal advice**: the hotel confirms the periods marked
"confirm locally" with its own advisers before relying on them.

## What is held, and why

| Data                                                                        | Where                                                                       | Why                                                               | Kept                                                                                                                                                     |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Booker's name, email, phone                                                 | `reservation`, `reservation_guest` row 1                                    | Making and confirming the booking                                 | Until the guest asks for erasure, or the hotel's own purge                                                                                               |
| Companions' details (name, address, date of birth, nationality, occupation) | `reservation_guest` rows 2..n                                               | The guest register Indian hotels must keep                        | Confirm locally (state police rules; often 1 year or more)                                                                                               |
| Government ID number and type                                               | `reservation`, `reservation_guest`                                          | Legal duty to record ID at check-in; Form C for foreign nationals | Confirm locally                                                                                                                                          |
| Special requests, staff notes                                               | `reservation_guest.specialRequest`, `reservation.notes`, `reservation_note` | Serving the stay                                                  | With the booking                                                                                                                                         |
| Guest profile (preferences, notes)                                          | `guest_profile`                                                             | Recognising a returning guest                                     | Until erased                                                                                                                                             |
| Raw OTA messages (name, contact)                                            | `channel_inbound_message.rawPayload`                                        | Dispute evidence for channel bookings                             | With the booking                                                                                                                                         |
| Charges and payments                                                        | `folio_line`                                                                | Accounts                                                          | Indefinitely: no personal data in a line                                                                                                                 |
| Issued invoices (bill-to name, address, GSTIN)                              | `invoice.document`                                                          | GST record, CGST Act s.36                                         | **72 months after the annual return's due date** for the invoice's financial year (an invoice of FY 2026-27 is kept to 31 Dec 2033). Never erased early. |
| Audit log                                                                   | `audit_log`                                                                 | Who did what                                                      | Indefinitely: holds ids and counts, never guest contact details                                                                                          |
| Backups and archived WAL                                                    | `BACKUP_DIR` and the encrypted off-site copy                                | Recovery                                                          | 14 days of dumps, 7 days of point-in-time recovery, 90 days off-site                                                                                     |

Shared with: Razorpay (online payments), the email provider, WhatsApp (Meta) or
MSG91 when the guest asks for a message to their phone, and authorities where
the law requires it. The booking site's privacy notice lists these.

## Answering a request

Admin app → **Guest data requests** (`/guest-data`). Find the guest by the
email and/or phone they wrote in with; matching ignores case, spaces and a +91
prefix. Every booking and profile that matches is listed, saying whether the
guest booked it or was a companion on it.

- **A copy** ("Download a copy", permission `data:export`): a JSON file of
  their profile, their own guest-list rows on each stay (never a companion's),
  the stays' dates, charges and invoice numbers, and notes about them. The ID
  number is masked. Send it to the guest from the hotel's address after
  checking it is really them. Audited as `GUEST_DATA_EXPORTED`.
- **Erasure** ("Erase", permission `guest_data:erase`, administrators only):
  tick what to erase and give the reason (when and how they asked). Their name
  becomes "Erased guest"; email, phone, address, date of birth, nationality,
  occupation, ID document, special requests and the booking's notes are
  removed; processed OTA messages lose their raw payload; ticked profiles are
  deleted. Status, dates, rooms, money and reports are unchanged. Audited as
  `GUEST_DATA_ERASED`, with counts and the reason only. **It cannot be undone.**

A booking cannot be erased while it is upcoming or in house, while its folio
has a balance either way, or while an OTA message about it is unprocessed. The
screen says which; finish the stay or settle first. Every ticked id is checked
again on the server, under lock, before anything is erased, and nothing is
erased if any of them fails.

Erasure is the one exception to "notes are never edited": a note's text is
replaced, its author and time are kept.

**Not covered by the button**, to do by hand when asked: the payment provider's
records (ask Razorpay), the OTA's own copy (the guest asks the OTA), messages
already delivered to the guest's inbox or phone, and backups, which age out on
the schedule above. An erased guest restored from a backup must be erased again.

## What the hotel decides

1. How long to keep the guest register and ID details for its state, then
   erase older stays on that schedule (an automatic purge is not built yet).
2. Who answers requests, and how a requester's identity is checked before a
   copy is sent.
3. The DPDP grievance contact shown in the privacy notice (the hotel's email
   and phone in Property Config).
