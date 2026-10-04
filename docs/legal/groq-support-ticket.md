# Groq support ticket: free-tier commercial use confirmation (draft for the owner to send)

Send from the account email that owns the GroqCloud organisation. Channel: console.groq.com support or the contact address listed in the Groq Services Agreement. Keep the reply with this file.

---

**Subject:** Confirmation of permitted use of the GroqCloud Free tier in a commercial SaaS application

Hello Groq team,

I operate a small software platform for interior design firms ([legal entity name, country]). I would like written confirmation of the following points regarding the GroqCloud **Free tier** before I rely on it in production.

1. **Commercial use.** Is it permitted to call the GroqCloud API on the Free tier from a commercial, multi-tenant SaaS application, where the end users are businesses (interior design firms) and their customers? We stay within the published rate limits and use a single organisation account.

2. **Single account.** We will use exactly one GroqCloud organisation for the platform. Our customers may optionally supply their own GroqCloud Free-tier API keys so that their jobs run under their own quota. Please confirm that this pattern complies with the one-free-account-per-person rule and does not count as circumventing rate limits.

3. **Data handling.** Please confirm that (a) Groq does not use API inputs or outputs to train models, (b) with Zero Data Retention enabled in Data Controls no inputs or outputs are retained, and (c) the Data Processing Addendum applies to Free-tier organisations.

4. **Models.** We intend to use `qwen/qwen3.8-27b` (currently listed as Preview) and `openai/gpt-oss-120b`. Is there any restriction on using Preview models in a production application beyond their possible withdrawal?

5. **End users in the EEA, Switzerland and the UK.** Are there regional restrictions on serving end users located there through the Free tier, and is the DPA with Standard Contractual Clauses available to Free-tier organisations for such use?

Our use is modest: floor-plan image reading into structured JSON, short text drafting and content moderation, all queued and cached, within published limits.

Thank you,

[Name]  
[Legal entity]  
[Email registered with GroqCloud]  
[Organisation ID from console.groq.com settings]

---

Record the answer in `docs/open-questions.md` (Q33) and `docs/dependencies.md` (Groq row). Until then `tenant.aiEnabled` stays true for Blacker Interiors only.
