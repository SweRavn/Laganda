// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's texts in sv, en and nb.

type Texts = Record<string, string>;

const sv: Texts = {
  "plugin.name": "Testbokning (ett påhittat bokningssystem)",
  host: "Bokningssystemets adress (slutar på .fake-booking.example)",
  apiKey: "Nyckel från bokningssystemet",
};

const en: Texts = {
  "plugin.name": "Test booking (a made-up booking system)",
  host: "The booking system's address (ends in .fake-booking.example)",
  apiKey: "Key from the booking system",
};

const nb: Texts = {
  "plugin.name": "Testbooking (et oppdiktet bookingsystem)",
  host: "Bookingsystemets adresse (slutter på .fake-booking.example)",
  apiKey: "Nøkkel fra bookingsystemet",
};

export const TEXTS = { sv, en, nb };
