NISAR DIGITAL SERVICES - DATABASE PERSISTENCE UPDATE

WHAT THIS UPDATE DOES
- Uses Neon PostgreSQL as the permanent application data store (not Render local JSON files).
- Creates the nds_app_state table and four initial data records automatically at first start.
- Stores partner applications/approved Partner IDs, password hashes, wallet balances, recharge requests, wallet history, service transactions and password reset requests in PostgreSQL.
- Keeps the same Partner ID and password after redeploy/restart. Login tokens expire after 7 days for security; the account and credentials do not expire.
- Only Admin endpoints can disable or re-enable an approved Partner ID.
- Does not automatically submit applications to government portals.

DEPLOY STEPS (Render)
1. Download and extract this ZIP.
2. Open the existing Render service: nisar-digital-services-api.
3. Confirm Root Directory = backend, Build Command = npm install, Start Command = npm start.
4. In Environment, keep the existing ADMIN_PIN and AUTH_SECRET values. Keep DATABASE_URL set to the Neon PRIMARY database connection string (not the read-only replica). Do not paste secrets into chat.
5. Save changes and deploy the latest code from the GitHub repository after replacing the repository contents with this ZIP's contents. Do not upload the ZIP file itself as a single file.
6. Wait for Deploy Succeeded. Open https://YOUR-RENDER-SERVICE.onrender.com/api/health . It should show ok:true and database:"connected".
7. The first successful start creates the PostgreSQL table and empty application data automatically. No manual SQL query is required.

IMPORTANT
- Use Neon PRIMARY connection string. Never use the read-only replica connection string.
- Do not delete the Neon database or nds_app_state table; doing so deletes partner and wallet data.
- Back up the Neon database regularly. A free database plan has provider quotas/limits and is not a guarantee of unlimited or permanent availability.
- Do not add secrets to GitHub. The ZIP intentionally contains no .env file.
- This ZIP starts with empty new partner, wallet, recharge and service-history data as requested. Existing accounts from any live server are not imported.
- Partner login session token expires after 7 days; the Partner ID/account does not expire. The partner can log in again with the same credentials. Admin can disable/enable the account.


AI ASSISTANT AND MULTILINGUAL TRANSLATION
- Optional: add GEMINI_API_KEY from Google AI Studio to Render environment variables.
- GEMINI_MODEL defaults to gemini-2.5-flash; override only with a model available to your AI Studio project.
- The assistant uses the live 2,509-service catalogue as context and is instructed to answer in the customer's language.
- Visible service names/categories are translated on demand for the selected language and cached for the current browser session.
- Google AI Studio free-tier quotas/rate limits apply. If quota is exhausted, translations may temporarily remain in the original language and the assistant may fall back to catalogue guidance.
