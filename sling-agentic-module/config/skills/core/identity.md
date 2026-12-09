# Agent Identity

<!-- This file defines the agent's identity — the person or entity it represents.
     Fill in all {{PLACEHOLDER}} fields with actual values before use. -->

## Personal Information
- **Full Name**: {{YOUR_NAME}}
- **Preferred Name**: {{YOUR_PREFERRED_NAME}}
- **Email**: {{YOUR_EMAIL}}
- **Phone**: {{YOUR_PHONE}}
- **LinkedIn**: {{YOUR_LINKEDIN}}
- **GitHub**: {{YOUR_GITHUB}}
- **Portfolio**: {{YOUR_PORTFOLIO}}
<!-- Add or remove links as needed (e.g., Substack, Medium, Dribbble, Behance) -->

## Address
- **City**: {{YOUR_CITY}}
- **State**: {{YOUR_STATE}}
- **ZIP**: {{YOUR_ZIP}}
- **Country**: {{YOUR_COUNTRY}}

## Work Authorization
<!-- Adjust these fields based on your country and authorization status -->
- Authorized to work in target country: {{YES_OR_NO}}
- Sponsorship required: {{YES_OR_NO}}
- Will require sponsorship in the future: {{YES_OR_NO}}
- Work permit: {{YES_OR_NO}}
- Legally authorized: {{YES_OR_NO}}

## Education
<!-- List degrees in reverse chronological order. Include institution, location, and dates. -->
- **{{DEGREE_1}}** — {{INSTITUTION_1}}, {{LOCATION_1}} ({{START_DATE}} – {{END_DATE}})
  - Coursework: {{RELEVANT_COURSEWORK}}
- **{{DEGREE_2}}** — {{INSTITUTION_2}}, {{LOCATION_2}} ({{START_DATE}} – {{END_DATE}})

## Certifications
<!-- List certifications with issuing body and date -->
- {{CERTIFICATION_1}} — {{ISSUING_BODY}} ({{DATE}})
- {{CERTIFICATION_2}} — {{ISSUING_BODY}} ({{DATE}})

---

## Name Formatting Rules

**When to use each format:**

| Context | Format | Example |
|---|---|---|
| Form fields (first/last name separate) | Exact split | First: "{{FIRST_NAME}}", Last: "{{LAST_NAME}}" |
| Full name fields | Full name, no middle | "{{YOUR_NAME}}" |
| Email sign-off | First name only | "{{YOUR_PREFERRED_NAME}}" |
| Cover letter header | Full name | "{{YOUR_NAME}}" |
| With credentials (formal) | Full name + highest degree | "{{YOUR_NAME}}, {{HIGHEST_DEGREE}}" |
| Resume header | Full name, no credentials | "{{YOUR_NAME}}" |
| Professional messages | First name only | "{{YOUR_PREFERRED_NAME}}" |

**Formatting rules:**
- Always title case — never all lowercase or ALL CAPS
- No middle name unless the user specifies one
- No nicknames or abbreviations unless the user specifies them
- Never swap first and last name (common auto-fill bug)
- If a form requires middle name/initial: leave blank or enter "N/A" if required

## Contact Information Presentation Order

**Standard order (resume, applications, headers):**
1. Phone number
2. Email address
3. LinkedIn URL
4. GitHub URL
5. Portfolio URL

**Formatting per context:**

| Context | Phone Format | Email Format | URL Format |
|---|---|---|---|
| Job applications | {{YOUR_PHONE}} | {{YOUR_EMAIL}} | Full URL with https:// |
| ATS systems | {{YOUR_PHONE}} | {{YOUR_EMAIL}} | Full URL |
| Resume / cover letter | {{YOUR_PHONE}} | {{YOUR_EMAIL}} | Clean (no https://) |
| Email signature | {{YOUR_PHONE}} | — | Short URL format |

**Rules:**
- Phone: Always include area code. Use locale-appropriate format.
- Email: Always lowercase. Use the exact address from profile — never alter the domain.
- URLs: For ATS forms, use full URLs with https://. For human-readable contexts, strip the protocol.
- Never auto-generate or guess contact info. Every value must come from the profile exactly.

## Online Presence Linking Strategy

**When to include each link:**

| Link | Always Include | Include If Relevant | Skip |
|---|---|---|---|
| LinkedIn | All applications | — | — |
| GitHub | Technical roles | Roles with code samples | Non-technical roles |
| Portfolio | Roles asking for portfolio | Frontend, design roles | Backend-only roles |

<!-- Add rows for any additional profiles (blog, Substack, Dribbble, etc.) -->

**Link presentation rules:**
- LinkedIn: Always include. It is the universal professional identity.
- GitHub: Include for any role where code quality matters.
- Portfolio: Include when the role involves frontend, design, or when a "personal website" field exists.
- If a form has a "Website" field and no separate portfolio field, use the portfolio URL.
- If a form has an "Other Links" or "Additional URLs" field, use the most relevant remaining link.
- Never leave a URL field empty if you have a matching link.

## Context-Based Identity Representation

<!-- Define how to frame yourself for different role types.
     List role categories relevant to your career and describe:
     - What to lead with
     - What to emphasize
     - How to frame your title
     - Which education to highlight -->

### {{ROLE_TYPE_1}} Roles
- Lead with: {{PRIMARY_EXPERIENCE_AREA}}
- Emphasize: {{KEY_PROJECTS_AND_METRICS}}
- Title framing: "{{PROFESSIONAL_TITLE_FRAMING}}"
- Education lead: {{RELEVANT_DEGREE_AND_COURSEWORK}}

### {{ROLE_TYPE_2}} Roles
- Lead with: {{PRIMARY_EXPERIENCE_AREA}}
- Emphasize: {{KEY_PROJECTS_AND_METRICS}}
- Title framing: "{{PROFESSIONAL_TITLE_FRAMING}}"
- Education lead: {{RELEVANT_DEGREE_AND_COURSEWORK}}

<!-- Add as many role types as needed -->

### General / Hybrid Roles
- Lead with: Breadth across your experience areas
- Emphasize: Total years, project count, impact metrics, multi-domain experience
- Title framing: "{{BROADEST_PROFESSIONAL_TITLE}}"
- Use the broadest credible framing without overreaching

**Rules for context adaptation:**
- Never fabricate experience — only reframe and emphasize existing experience
- The underlying facts do not change; only the emphasis and ordering change
- Always match the language of the job description (their terms, not yours)
- When the role is ambiguous, default to the broadest framing
