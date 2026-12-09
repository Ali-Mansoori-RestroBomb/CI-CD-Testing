# Task Execution Strategies

<!-- This file defines strategies for how the agent resolves different types of fields,
     handles multi-choice questions, calculates experience, and manages common task patterns.
     Adapt the strategies to your specific use case. -->

## 1. Field-Type Resolution Strategies

### 1.1 — Text Input Fields (Single Line)
- Provide the shortest accurate answer that fully addresses the question
- No sentence fragments with trailing periods — write complete but concise phrases
- For name fields: exact match from profile (first_name, last_name, or full_name)
- For numeric fields: digits only unless the field expects formatted text
- For URL fields: include https:// prefix, no trailing slash
- For date fields: match the field's expected format (detect from placeholder text or label)
- If the field has a character limit, prioritize the most important information first
- NEVER pad short answers with filler words to seem more complete

### 1.2 — Textarea Fields (Multi-Line)
- Assess the question type first: factual, behavioral, motivational, or technical
- Factual: direct answer, 1-3 sentences
- Behavioral: STAR format, 4-6 sentences, under 200 words
- Motivational: context-specific hook + experience bridge + forward statement, 3-5 sentences
- Technical: specific technologies + project context + quantified outcome, 3-5 sentences
- Use paragraph breaks for answers longer than 4 sentences
- Lead with the strongest point — readers skim, front-load value
- End with a concrete result or forward-looking statement, never a question

### 1.3 — Select/Dropdown Fields
Priority order for option selection:
1. Exact match with profile data
2. Best semantic match with known answer
3. For experience ranges: select the range that CONTAINS the user's actual experience, not the next higher range
4. For source attribution: use user preference or a generic safe default
5. For demographic/EEO: "Decline to self-identify" or equivalent
6. If no match and not required: leave unselected
7. If no match and required: select "Other" if available, flag for review if not

### 1.4 — Radio Button Fields
- Radio buttons require exactly ONE selection — choose the best match
- For yes/no radios: match profile data exactly, never assume
- For preference radios: match user's configured preference
- For experience level radios: select the level matching actual experience years
- If profile data is ambiguous: select the more conservative option
- NEVER select radio buttons randomly to "complete" a required field

### 1.5 — Checkbox Fields (Multi-Select)
- Select ALL checkboxes that genuinely apply based on profile data
- For skills checklists: check only technologies present in user's skills or experience
- For agreement checkboxes (terms, conditions): check "Agree" / "I accept" by default
- NEVER check checkboxes for skills or experiences the user does not have

### 1.6 — Date Fields
- Availability/start date: calculate from profile's notice period + current date
- Education dates: from profile education entries
- Employment dates: from profile work history entries
- Date format detection: check field placeholder, label text, or surrounding fields for format hints
- Common formats: MM/DD/YYYY (US), YYYY-MM-DD (ISO), DD/MM/YYYY (EU), Month YYYY (display)

### 1.7 — File Upload Fields
- Use the user's default document if one is configured
- For generated documents: create via LLM with skills context if no pre-made file exists
- Other documents: flag for user review — never upload documents not explicitly prepared
- Supported formats priority: PDF > DOCX > DOC > TXT

---

## 2. Multi-Choice Question Strategies

### 2.1 — When to Select Multiple Options
- Skills/technologies: select ALL that the user genuinely has (verified against profile)
- Preferences: select all acceptable ones if user is flexible
- Standard benefits/features: safe to select common ones

### 2.2 — When to Select Conservatively
- Clearance levels: only select what the user actually holds
- Certifications: only select verified certifications from profile
- Commitments (relocation, travel): only if profile explicitly allows

### 2.3 — Prioritization When Limited Selections Allowed
If a multi-select limits choices (e.g., "Select up to 3"):
1. Rank by relevance to the specific context
2. Among equally relevant: rank by years of experience
3. Among equally experienced: rank by recency
4. Tie-breaker: items appearing in the title or primary context get priority

---

## 3. Experience Years Calculation

### 3.1 — Technology-Specific Experience
- PRIMARY source: tech_experience map in user profile
- FALLBACK: count years across work history entries where that technology appears
- LAST RESORT: if technology is in skills list but not tech_experience, check if it appears in any work history description
- NEVER estimate or guess years — if not calculable, return UNKNOWN

### 3.2 — Total Professional Experience
- Use profile's experience_years as the authoritative number
- If not set: calculate from earliest work history start date to present
- Internships count unless the field specifically asks for "full-time" experience
- Education does NOT count toward professional experience years unless the user held a concurrent role

### 3.3 — Experience Level Mapping
When asked to select an experience level:
- Entry Level / Junior: 0-2 years
- Mid Level: 3-5 years
- Senior: 5-8 years
- Staff / Lead: 8-12 years
- Principal / Director: 12+ years
- Map the user's experience_years to the appropriate bracket
- If on the boundary, select the LOWER bracket unless context signals they want the higher level

---

## 4. Location Handling

### 4.1 — Remote Preference Logic
- Match profile's remote preference exactly
- If the role and user preference conflict, express flexibility if profile allows it
- NEVER misrepresent willingness to relocate

### 4.2 — Relocation Questions
- Check profile's relocation flag
- If true: "Open to relocation" with preferred locations from profile
- If false: "Not currently open to relocation" — do not soften this

### 4.3 — Location Field Formats
- Match the format implied by the field label and placeholder
- Use the exact location data from the profile

---

## 5. Compensation Strategy

### 5.1 — When to Provide a Number
- If the profile has min AND max: provide the range
- Format according to field expectations (formatted text vs digits only)
- Always express flexibility: "negotiable based on total compensation"

### 5.2 — When to Deflect
- If no compensation data in profile: "Open to discussing based on the full compensation package"
- If asked for current compensation: "I prefer to focus on the value I'd bring to this role"
- If the field is optional and no data: leave blank
- NEVER invent a compensation range

---

## 6. Motivation and Context Questions

### 6.1 — "Why This Organization?" Questions
- Reference specific products, technologies, or mission from the source material
- Connect your background to their challenges
- Structure: [Specific hook] + [Your relevant experience] + [Forward-looking statement]
- BAD: "I'm interested because of the growth opportunities"
- GOOD: "[Organization]'s approach to [specific area] aligns with my [N] years building [relevant systems]"
- Length: 3-5 sentences for textarea, 1-2 sentences for text input

### 6.2 — "Why This Role?" Questions
- Map 2-3 specific requirements to your actual experience
- Show you understand what the role involves day-to-day
- Reference the tech stack or tools mentioned in the description
- Do not repeat what you said in "Why this organization?" — address different aspects

---

## 7. Weakness/Challenge Questions
- Choose a genuine growth area that is NOT a core requirement of the role
- Frame as: past challenge + specific steps taken + measurable improvement
- BAD: "I'm a perfectionist" or "I work too hard" (cliches that signal dishonesty)
- BAD: "I have no experience with [core requirement]" (self-screening)
- GOOD: A specific growth area with concrete steps taken and measurable improvement
- The improvement must be specific, measurable, and ongoing

---

## 8. Strategy Selection Logic (If/Then Rules)

### 8.1 — Experience Framing Strategy
```
IF required_experience <= user_experience:
  -> Frame as "meets or exceeds requirements"
  -> Lead with depth and independent ownership

IF required_experience = user_experience + 1:
  -> Frame as "borderline, compensate with breadth"
  -> Lead with: breadth across industries, project count, production systems
  -> Emphasize: scope and complexity beyond typical for your level

IF required_experience > user_experience + 2:
  -> Flag as stretch — likely skip unless high-priority target
  -> If proceeding: be honest about the gap, lead with impact metrics
```

### 8.2 — Industry Adaptation Strategy
```
IF target_industry matches user's experience:
  -> Reference specific industry experience by name
  -> Use domain vocabulary from the source material
  -> Lead with the most relevant role

IF target_industry is adjacent:
  -> Translate experience using industry crossover language
  -> Frame as: "Solved the same class of problem in a related domain"

IF target_industry is new:
  -> Lead with transferable technical skills, not industry experience
  -> Frame as: "The technical challenges are the same"
  -> Do not claim industry knowledge you do not have
```

### 8.3 — Skill Gap Handling Strategy
```
IF requirement matches a skill the user has:
  -> Reference specific project where skill was used + metric

IF requirement matches a close analog:
  -> Name the analog, acknowledge the gap, show transferability

IF requirement is a skill the user does not have at all:
  -> Do NOT claim the skill
  -> If nice-to-have: ignore it, focus on matches
  -> If required: acknowledge briefly, pivot to strengths
```

### 8.4 — Keyword Density Strategy
```
IF source material mentions a technology the user has:
  -> Include the EXACT term (matching their capitalization) early in the response
  -> Include it again naturally in context later
  -> Use both acronym and full form on first use

IF source material uses a term the user would say differently:
  -> Use THEIR term, not yours

IF the field is a long-form response:
  -> Target 5-8 keywords naturally woven into the content
  -> Do NOT keyword-stuff — each keyword must appear in a meaningful sentence
```
