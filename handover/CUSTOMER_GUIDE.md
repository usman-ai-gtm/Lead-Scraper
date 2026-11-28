# USMAN AI GTM — Customer User Guide & Operations Manual

## Welcome to USMAN AI GTM

USMAN AI GTM is your complete sales prospecting, lead intelligence, and outreach automation platform. This guide explains how to find high-value B2B prospects, manage them in your CRM, and send hyper-personalized cold outreach.

---

## 1. Setting Up Your Business Profile

Before generating leads or emails, complete your **Business Profile** (`/app/business-profile`):

1. **Company Name & Website:** Enter your company or agency name and domain.
2. **Products & Services Description:** Describe what you offer and what problems you solve for clients.
3. **Ideal Customer Profile (ICP):** Specify your target industries (e.g., "Dental Clinics", "SaaS Startups", "Logistics").
4. **Preferred Outreach Language:** Choose whether your cold emails should be generated in English, German, French, Spanish, Arabic, or dynamically match prospect countries.
5. Click **Save Business Profile**. The AI engine will tailor all searches and email drafts to this profile.

---

## 2. Generating B2B Leads via "Find Leads"

Navigate to `/app/leads`:

1. **Natural Language Search:**
   - Type your request in plain language:
     - *"Find 25 digital marketing agencies in Dubai with email and phone"*
     - *"Need 50 real estate brokers in Toronto with verified contact info"*
2. **Contact Requirement:**
   - The default filter is **Email & Phone**. Every qualified lead returned will have verified contact channels.
3. **Executing Search:**
   - Click **Run Discovery Pipeline**. Watch the real-time 8-stage progress tracker.
4. **Reviewing Results:**
   - **Verified Complete Leads:** Displays business name, website, verified email, telephone, location, and composite Lead Quality Score.
   - **Partial Contacts:** Shows leads discovered with a website and partial info. Click **Enrich** to fetch missing contacts.
5. **Saving to CRM:** Discovered leads are automatically persisted to your private workspace.

---

## 3. Local Business Discovery via "Google Maps"

Navigate to `/app/google-maps`:

1. Enter your target business category (e.g., *"Roofing Contractors"*, *"Luxury Car Dealerships"*).
2. Enter target City and Country.
3. Click **Search Maps Places**. The engine queries Google Maps Places, crawls official business websites for published email addresses, and extracts normalized local phone numbers.
4. **WhatsApp Click-to-Chat:** For leads with international mobile numbers, click the **WhatsApp** icon to immediately launch a direct chat in WhatsApp Web or Desktop.

---

## 4. Managing Prospects in Mini CRM

Navigate to `/app/crm` and `/app/saved-leads`:

- **Kanban Board:** Drag and drop deals across stages:
  - `New Lead` -> `Qualified` -> `Contacted` -> `Replied` -> `Meeting` -> `Proposal` -> `Won` -> `Lost`
- **Deal Valuation:** Assign contract values to track total pipeline value and closed revenue.
- **Notes & Follow-ups:** Record client call notes and set follow-up reminders.
- **Exporting Data:** Export filtered lead lists to CSV or JSON for external campaigns at any time.

---

## 5. Intelligent Cold Email Outreach

Navigate to `/app/cold-email` or click **Personalize Email** next to any saved lead:

1. **AI Personalization:** The engine reads the lead's website summary, industry signals, and your Business Profile to compose a relevant, non-spammy B2B pitch.
2. **Voice Prompts:** Click the microphone icon to speak custom instructions in Urdu, Hindi, Arabic, or English (e.g., *"Make it very friendly and offer a free 15-minute audit"*).
3. **Dispatching via Gmail:**
   - Connect your Google Account via OAuth.
   - Review the generated draft, make manual edits if desired, and click **Send via Gmail**.
   - The email is sent directly from your authentic Gmail account, guaranteeing maximum inbox deliverability.
