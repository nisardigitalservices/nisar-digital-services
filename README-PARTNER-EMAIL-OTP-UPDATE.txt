NISAR DIGITAL SERVICES — RETAILER / DISTRIBUTOR UPDATE
=====================================================

Included changes:
- Retailer registration fee ₹299; Distributor registration fee ₹499.
- Registration email OTP (10-minute expiry, 5 attempts, 60-second resend cooldown).
- Separate partner-payment.html page with QR selection and UTR submission.
- Admin review remains manual; only applications with submitted UTR appear in Pending Partner Registrations.
- On approval, partner ID and generated password are emailed to the registered email.
- Password reset uses registered email OTP, then Admin approval; the new password is encrypted at rest while awaiting approval and emailed after approval.
- Updated styling is scoped to partner registration and password reset/payment pages.
- Existing catalogue, wallet, and unrelated website features are retained.

RENDER ENVIRONMENT VARIABLES REQUIRED (set privately in Render; do not commit secrets):
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=your Gmail address
SMTP_PASS=Google App Password (16 characters; never use your normal Gmail password)
SMTP_FROM=NISAR DIGITAL SERVICES <your Gmail address>

Keep existing DATABASE_URL, ADMIN_PIN, AUTH_SECRET and DATA_DIR settings unchanged.
Backend dependency nodemailer is included in backend/package.json. The backend sends email through Gmail SMTP when SMTP_* variables are configured; Brevo is an optional fallback. Deploy backend with backend as its configured root directory (or preserve your existing Render root-directory setup).

IMPORTANT PAYMENT NOTE:
The QR/UTR flow records a payment claim and sends it to Admin for manual verification. A UTR entry does not independently verify bank settlement. Admin must check the payment in the receiving account before approval.

GMAIL SETUP:
Enable 2-Step Verification on the Gmail account, create a Google App Password, and set it as SMTP_PASS in Render Environment settings. Do not share the App Password or OTP in chat.

TESTING STATUS:
Code-level syntax and package checks must be run before deployment. Live Gmail delivery, Meta template approval/delivery, payment settlement, Neon connectivity, and Render deployment require your private account credentials and cannot be truthfully certified from an offline ZIP. The UTR flow is a manual payment claim, not automatic bank verification.


CURRENT GMAIL SENDER (December 2026): syednisar2131@gmail.com
Set SMTP_USER=syednisar2131@gmail.com and SMTP_FROM=NISAR DIGITAL SERVICES <syednisar2131@gmail.com> in Render Environment. SMTP_PASS must be a Google App Password generated from this same Gmail account. Do not put the App Password in this ZIP or commit it to GitHub.
