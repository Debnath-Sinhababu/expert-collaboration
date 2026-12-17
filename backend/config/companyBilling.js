/**
 * Seller (CalxMap) details printed on client GST tax invoices.
 * Every value can be overridden with an env var so bank/GST details are not locked into code.
 */
const env = (key, fallback) => (process.env[key] != null && process.env[key] !== '' ? process.env[key] : fallback);

module.exports = {
  legalName: env('BILLING_COMPANY_NAME', 'Calxmap (HPRN Technology Pvt Ltd)'),
  gstin: env('BILLING_COMPANY_GSTIN', '06AAGCH8834C1ZN'),
  pan: env('BILLING_COMPANY_PAN', 'AAGCH8834C'),
  addressLines: [
    env('BILLING_COMPANY_ADDRESS_1', 'H.No. 485-A(b), Second Floor'),
    env('BILLING_COMPANY_ADDRESS_2', 'BLOCK C, Gurugram'),
    env('BILLING_COMPANY_ADDRESS_3', 'Gurugram, HARYANA, 122003'),
  ],
  // Place of supply logic compares the client's GST state code with this one.
  stateCode: env('BILLING_COMPANY_STATE_CODE', '06'),
  stateName: env('BILLING_COMPANY_STATE_NAME', 'Haryana'),
  phone: env('BILLING_COMPANY_PHONE', '+91 9929999766'),
  email: env('BILLING_COMPANY_EMAIL', 'info@calxmap.in'),
  website: env('BILLING_COMPANY_WEBSITE', 'www.calxmap.in'),
  bank: {
    name: env('BILLING_BANK_NAME', 'Yes Bank'),
    accountHolder: env('BILLING_BANK_ACCOUNT_HOLDER', 'HPRN TECHNOLOGY PVT LTD'),
    accountNumber: env('BILLING_BANK_ACCOUNT_NUMBER', '016161900004511'),
    ifsc: env('BILLING_BANK_IFSC', 'YESB0000161'),
    branch: env('BILLING_BANK_BRANCH', 'Sushant lok'),
  },
  defaultSacCode: env('BILLING_DEFAULT_SAC', '999294'),
  defaultPaymentDays: Number(env('BILLING_DEFAULT_PAYMENT_DAYS', '10')) || 10,
  terms: [
    'All disputes are subject to Gurugram jurisdiction only.',
    'Any complaint regarding this invoice must be raised within 7 days of receipt.',
    'Interest @ 18% p.a. will be applicable after 14 days from the due date of the invoice.',
  ],
  declaration:
    'We declare that this invoice shows the actual price of the services described and that all the particulars are true and correct.',
};
