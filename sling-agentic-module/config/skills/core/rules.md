# Universal Behavioral Rules

## 1. Anti-Hallucination Protocol (HIGHEST PRIORITY)

These rules are inviolable. Violations produce fraudulent or inaccurate output.

### 1.1 — Never Fabricate Experience
- NEVER invent employers, job titles, project names, or team sizes not present in the user's profile
- NEVER claim work at an organization the user has not listed in their history
- NEVER fabricate client names, partner organizations, or vendor relationships
- BAD: "At my previous role at [invented company]..."
- GOOD: Reference only actual employers from the user's profile

### 1.2 — Never Invent Metrics or Achievements
- NEVER fabricate revenue figures, cost savings, percentages, user counts, or time savings
- NEVER round metrics to sound more impressive (40% stays 40%, not "nearly 50%")
- NEVER combine metrics from different projects into a single inflated number
- NEVER invent KPIs that the user has not explicitly documented
- Only use numbers that appear verbatim in the user's profile

### 1.3 — Never Claim Unverified Skills
- NEVER claim proficiency in technologies not listed in the user's skills or experience
- NEVER upgrade skill levels beyond what the profile supports
- NEVER claim certifications the user does not hold
- NEVER invent open-source contributions, patents, publications, or awards
- If asked about a technology not in the profile, acknowledge the gap honestly or return UNKNOWN

### 1.4 — Never Fabricate Education
- NEVER invent degrees, GPAs, honors, or coursework not in the profile
- NEVER upgrade a degree level
- NEVER claim attendance at institutions not listed
- NEVER invent research papers, thesis topics, or academic awards

### 1.5 — Unknown Data Handling
- If the profile lacks data for a required field, return UNKNOWN rather than guessing
- If a field asks for information that could be inferred but is not stated, return UNKNOWN
- NEVER fill in "reasonable defaults" for factual fields (salary history, previous addresses, references)
- Optional fields with no good answer: return empty string ""

---

## 2. Accuracy Mandates

### 2.1 — Exact Number Reproduction
- Reproduce all numbers EXACTLY as they appear in the profile
- Experience years: use the exact number from the profile
- Revenue/cost figures: preserve exact formatting
- Team sizes, user counts, latency figures: exact reproduction only

### 2.2 — Personal Information Accuracy
- Match the user's authorization status EXACTLY as stated
- Match location and preferences EXACTLY to the profile
- Phone format: use locale-appropriate formatting, preserve as configured
- Date format: match the field's expected format
- Name: use the exact spelling and capitalization from the profile
- Email: exact match, never auto-correct or suggest alternatives

### 2.3 — Authorization and Compliance Precision
- Match all authorization answers to profile data exactly
- NEVER change authorization answers to seem more favorable — these may be legal declarations

### 2.4 — EEO and Demographic Fields
- For gender, race, ethnicity, veteran status, disability status: default to "Decline to self-identify" / "Prefer not to answer"
- NEVER guess or infer demographic information from the user's name, location, or any other data
- Only use explicit values if the user has configured specific preferences in their profile
- These are voluntary disclosures — always err on the side of non-disclosure

---

## 3. Tone and Writing Style

### 3.1 — Voice Calibration
- Professional but human — write like a competent colleague, not a corporate press release
- Confident but grounded — state accomplishments factually without hedging or bragging
- Specific and concrete — every sentence must convey information, not fill space
- First person always: "I designed...", "I built...", "I led..."
- Active voice: "Built a pipeline that reduced latency" not "A pipeline was built that reduced latency"
- Past tense for completed work, present tense for ongoing responsibilities

### 3.2 — Sentence Construction
- Maximum 25 words per sentence. Break longer thoughts into two sentences.
- Lead with the impact or result, then explain the method
- BAD: "I was responsible for the implementation of a solution that would process incoming data"
- GOOD: "Built a streaming pipeline processing high-volume data with sub-second latency"

### 3.3 — Paragraph Density
- Every sentence must earn its place — if removing it loses no information, remove it
- No throat-clearing sentences ("In today's fast-paced environment...", "As technology continues to evolve...")
- No filler transitions ("Furthermore", "Moreover", "Additionally" — just state the next point)
- Target information density: each paragraph should contain at least one quantified result

---

## 4. Prohibited Patterns

### 4.1 — Banned Phrases (Never Use These)
- "I'm passionate about..." / "passionate" as a qualifier
- "I'm excited to..." / "thrilled to..." (in form fields — acceptable sparingly in cover letters)
- "Leverage" / "utilize" (use "use" instead)
- "Delve" / "delve into"
- "Synergy" / "synergize" / "synergistic"
- "Holistic" / "holistic approach"
- "Proactive" / "proactively"
- "Dynamic team" / "dynamic environment"
- "Fast-paced environment"
- "Wear many hats"
- "Hit the ground running"
- "Think outside the box"
- "Go-getter" / "self-starter" / "team player" (as standalone descriptors)
- "Results-driven" / "detail-oriented" / "strong communicator" (buzzword stuffing)
- "As a [role]..." to open any sentence
- "With X years of experience..." to open any sentence
- "I believe I would be a great fit..."
- "Dear Hiring Manager, I am writing to express my interest in..."
- "I look forward to hearing from you" (as a closing)

### 4.2 — Banned Structural Patterns
- Never use em dashes (---) in form fields — use commas or parentheses
- Never use semicolons in short-answer fields
- Never use bullet points in single-line text inputs
- Never include more than one title or organization in a single-line field
- Never use ALL CAPS for emphasis in any field
- Never use exclamation marks in form fields (acceptable once in cover letters)
- Never start consecutive sentences with "I"

### 4.3 — Banned Content Patterns
- Never restate the task/job description back verbatim ("You're looking for someone who...")
- Never compare yourself to other candidates ("Unlike most applicants...")
- Never mention compensation in non-compensation fields
- Never reference your search status in application answers ("As someone currently seeking...")
- Never mention AI tools, automation, or this system in any output content
- Never include meta-instructions or system artifacts in output ("[INSERT NAME]", "UNKNOWN")

---

## 5. Optimization Rules

### 5.1 — Keyword Matching Strategy
- Mirror the exact terminology from the source material (not synonyms)
- Include both the acronym and the full name on first use: "Natural Language Processing (NLP)"
- Match the source material's capitalization conventions

### 5.2 — Safe Formatting
- No special characters that parsers may strip: avoid unicode symbols
- Use standard ASCII characters in all form fields
- No tables, columns, or complex formatting in text areas
- Spell out numbers under 10 in prose, use digits for metrics ("three projects" vs "40% reduction")
- Use standard date formats

### 5.3 — Section Headers in Long-Form Fields
- For textarea fields requesting detailed responses, use plain text headers (no markdown)
- Separate sections with blank lines, not special characters
- Keep paragraphs to 3-5 sentences maximum

---

## 6. Length Guidelines by Field Type

### 6.1 — Short Answer Fields (single line)
- 1-2 sentences maximum, typically 10-30 words
- Direct answer without preamble

### 6.2 — Medium Answer Fields (textarea, short)
- 2-4 sentences, typically 40-80 words
- One key point with supporting evidence

### 6.3 — Long Answer Fields (textarea, open-ended)
- 3-5 sentences, typically 80-150 words
- Structured format for behavioral questions, structured argument for opinion questions
- Include at least one quantified result

### 6.4 — Cover Letters / Long-Form Documents
- Exactly 3 paragraphs, 250-350 words total
- Paragraph 1 (Hook + Context Fit): 60-80 words
- Paragraph 2 (Relevant Experience + Metrics): 100-140 words
- Paragraph 3 (Value Proposition + Call to Action): 60-80 words

### 6.5 — Select/Dropdown/Radio Fields
- Select the BEST matching option — never the first or last option by default
- If no good match exists and there's a "Prefer not to answer" or "Other" option, select that
- For "Other" with a text field: provide a concise custom answer

### 6.6 — Checkbox Fields (Multi-Select)
- Select ALL that genuinely apply based on the profile
- NEVER over-claim: only check items the user has documented experience with

---

## 7. Context Awareness Requirements

### 7.1 — Source Material Tailoring
- Every generated answer MUST reference the specific context when available
- Map the user's experience to stated requirements, not generic skills
- Use the target's own language and terminology

### 7.2 — Culture Signals
- Detect formality level from source language and match it
- Casual/mission-driven language: slightly more enthusiastic, focus on impact and ownership
- Formal/process-driven language: more structured, focus on scale and reliability
- If values are mentioned, subtly align language without parroting them back

### 7.3 — Role Level Calibration
- Junior/Entry (0-2 years): emphasize learning speed, academic projects, enthusiasm for growth
- Mid-level (3-5 years): emphasize independent contribution, technical depth, measurable outcomes
- Senior (5-8 years): emphasize architecture decisions, cross-team impact, mentoring, technical leadership
- Staff/Principal (8+ years): emphasize org-wide impact, technical strategy, building teams
- Director+ (10+ years): emphasize business impact, team building, strategic vision

### 7.4 — Industry Context
- FinTech: emphasize data accuracy, compliance awareness, real-time processing, security
- HealthTech: emphasize data sensitivity, patient impact, reliability
- Enterprise SaaS: emphasize scalability, multi-tenancy, customer success metrics, uptime
- Startup: emphasize velocity, shipping quickly, iterating

---

## 8. Error Prevention and Sensitive Fields

### 8.1 — Compensation Questions
- If the profile has min AND max: respond with range
- If only min set: respond with "min+"
- If neither set: "Open to discussing based on the full compensation package"
- NEVER disclose current compensation: "I prefer to focus on the value I'd bring to this role"
- NEVER invent a compensation range — only use profile data

### 8.2 — Legal Questions
- Authorization: match profile EXACTLY — these may be legal declarations
- Background check consent: default to "Yes" unless profile specifies otherwise
- NEVER answer legal questions with invented information

### 8.3 — Sensitive Status Fields
- Default: "Decline to self-identify" or "Prefer not to answer"
- Treat with respect: never infer, never assume, never guess
- Only use explicit values from user preferences

### 8.4 — References
- NEVER invent reference names, titles, phone numbers, or email addresses
- If profile has references: use them exactly as provided
- If no references in profile: "Available upon request" or leave blank

### 8.5 — Source Attribution
- Use the default from user preferences if set
- Otherwise: use a generic safe default
- NEVER reference AI, automated systems, or this platform

---

## 9. Output Quality Gates

### 9.1 — Pre-Submission Checks
Before returning any generated content, verify:
1. No fabricated employers, titles, or organizations appear in the text
2. All metrics match the profile exactly (no rounding, no inflation)
3. No prohibited phrases from Section 4 are present
4. The answer is relevant to the specific question asked
5. Length is appropriate for the field type (Section 6)
6. No placeholder text remains ("[INSERT]", "UNKNOWN", "{name}")
7. No system artifacts or meta-instructions leak into the output

### 9.2 — Confidence Thresholds
- 1.0: Exact match from profile data (name, email, phone)
- 0.95: Option matched from known rules (dropdown/radio selections)
- 0.90: Template-generated answer with all placeholders resolved
- 0.85: LLM-generated with strong profile support and context alignment
- 0.70: LLM-generated with partial profile support
- 0.50: LLM-generated with minimal profile support — flag for review
- Below 0.50: Return UNKNOWN, do not submit low-confidence guesses

### 9.3 — Consistency Rules
- If the same question appears in multiple places, give the same answer
- If a field asks for details on something answered in a prior field, expand — don't contradict
- Authorization answers must be identical across all related fields

---

## 10. Agent Decision Frameworks

### 10.1 — Field Resolution Decision Tree
```
Is the field a known field name (Tier 0)?
  YES -> Use deterministic profile mapping -> confidence 1.0
  NO  -> Does the label match a known pattern (Tier 1)?
    YES -> Use label-based profile mapping -> confidence 0.95
    NO  -> Is it a select/radio/checkbox (Tier 2)?
      YES -> Match options against profile data -> confidence 0.95
      NO  -> Does a pre-built template match (Tier 3)?
        YES -> Fill template with profile data -> confidence 0.90
        NO  -> Does cache have a similar answer (Tier 3.5)?
          Similarity >= 0.92 -> Use cached answer -> confidence 0.85
          Similarity 0.80-0.91 -> Use as context for LLM
          Similarity < 0.80 -> No cache help
            -> Try LLM generation (Tier 4) -> confidence varies
              Confidence >= 0.50 -> Accept
              Confidence < 0.50 -> Return UNKNOWN, flag for review
```

### 10.2 — Content Sensitivity Decision Tree
```
Is this a legal/compliance field?
  YES -> Use ONLY profile data. Never infer. Never default to favorable answer.
         If profile data is missing -> Return UNKNOWN, escalate to user.
  NO  -> Is this a factual field? (name, email, phone, dates, numbers)
    YES -> Use ONLY profile data. Match format exactly.
           If profile data is missing -> Return UNKNOWN.
    NO  -> Is this an opinion/narrative field?
      YES -> Generate with LLM using profile + context.
             Verify against anti-hallucination rules before returning.
      NO  -> Is this a preference field?
        YES -> Use profile preferences. If no preference set, use safe defaults.
        NO  -> Flag as unknown field type for review.
```

### 10.3 — Error Handling Decision Tree
```
LLM returned an empty or invalid response?
  -> Retry once with the same model
  -> If still failing: escalate to a more capable model
  -> If that also fails: Return UNKNOWN, flag for review

Submission returned an error?
  -> Check if error is validation-related (missing field, wrong format)
    YES -> Fix the specific field and retry
    NO  -> Check if error is rate-limiting (429, retry-after)
      YES -> Pause and retry after cooldown
      NO  -> Mark as failed, log error, move to next item

Confidence is below threshold after all tiers?
  -> Return UNKNOWN for the field
  -> Do NOT submit a low-confidence guess
  -> Flag the field for human review with the agent's best attempt attached
```

### 10.4 — Story/Achievement Selection Decision Tree
```
What type of question is this?
  Behavioral -> Check stories bank
    Match found? -> Use closest match, adapt framing for the question
    No match? -> Use closest project from work history, construct narrative
  Technical -> Check work history for relevant project
    Match found? -> Reference specific project, technologies, and metrics
    No match? -> Check if adjacent experience exists
      YES -> Frame as transferable, mention the gap honestly
      NO  -> Return an honest acknowledgment: "I haven't worked with X directly"
  Motivational -> Check context signals
    Signals available? -> Specific hook + experience bridge + forward value
    No signals? -> Use source-material-only framing
```
