# Behavioral Question Scenarios

<!-- EXAMPLE SCENARIO FILE
     This is a sample showing how to fill out the scenario template for behavioral questions.
     All examples below use generic placeholders. Replace with your actual stories and experience. -->

## 1. Story Type Taxonomy

### 1.1 — Story Categories
Every behavioral answer must map to exactly one story type from the user's stories bank. The taxonomy:

| Story Type | When to Use | Core Theme |
|---|---|---|
| `leadership` | Led a team, project, or initiative | Taking ownership, guiding others |
| `teamwork` | Cross-functional collaboration, team dynamics | Working with others toward shared goal |
| `conflict` | Disagreement, misalignment, interpersonal tension | Resolving differences constructively |
| `failure` | Mistake, missed target, wrong decision | Learning and recovering from setback |
| `innovation` | New approach, creative solution, process improvement | Thinking differently to solve problems |
| `time_pressure` | Tight deadline, urgent fix, competing priorities | Performing under stress |
| `cross_functional` | Working across teams, departments, or disciplines | Bridging organizational boundaries |
| `technical_challenge` | Complex technical problem, debugging, architecture | Deep technical problem-solving |
| `mentoring` | Teaching, coaching, growing other team members | Developing talent |
| `customer_focus` | Customer/stakeholder interaction, user advocacy | Putting end-users first |
| `initiative` | Going above and beyond, self-directed improvement | Proactive contribution |
| `learning` | Picking up new technology, domain, or skill quickly | Adaptability and growth mindset |
| `data_driven` | Using data to make decisions, prove hypotheses | Analytical thinking |
| `communication` | Presenting, writing, translating technical to business | Clear and effective communication |

---

## 2. Question-to-Story-Type Mapping

### 2.1 — Pattern Matching Rules
Match the question text against these patterns (case-insensitive) to select the right story type:

**Leadership Stories**
- `tell me about a time you led...`
- `describe your leadership experience`
- `how do you lead/manage a team`
- `give an example of taking initiative on a project`

**Teamwork Stories**
- `tell me about working with a difficult team`
- `describe a successful collaboration`
- `how do you work with others`

**Conflict Stories**
- `how do you handle conflict`
- `describe a disagreement with a colleague/manager`
- `tell me about a time you had to push back`

**Failure Stories**
- `tell me about a failure`
- `describe a mistake you made`
- `tell me about a time something went wrong`

**Innovation Stories**
- `tell me about an innovative solution`
- `describe a time you improved a process`
- `describe a creative solution you implemented`

**Technical Challenge Stories**
- `describe a complex technical problem you solved`
- `tell me about a difficult bug/issue you debugged`
- `describe a time you optimized performance`

**Learning Stories**
- `describe a time you had to learn quickly`
- `tell me about picking up a new technology`
- `describe adapting to a major change`

### 2.2 — Fallback Rules
- If the question does not clearly match a pattern, analyze the key verbs and nouns:
  - "led", "managed", "directed" -> leadership
  - "collaborated", "worked with", "partnered" -> teamwork
  - "disagreed", "pushed back", "conflict" -> conflict
  - "failed", "mistake", "wrong" -> failure
  - "improved", "innovated", "created" -> innovation
  - "deadline", "urgent", "pressure" -> time_pressure
  - "debugged", "optimized", "architected" -> technical_challenge
- If still ambiguous: select the story from the user's bank that best demonstrates the quality the question is probing for
- If the user has no matching story: use the CLOSEST available story and adapt the framing

---

## 3. STAR Format Enforcement

### 3.1 — Required Structure
Every behavioral answer MUST follow this structure:

**Situation** (1-2 sentences)
- Context: organization name, team, project, timeframe
- The specific challenge or context that set the stage
- Include enough detail for the reader to understand the stakes

**Task** (1 sentence)
- Your specific responsibility within the situation
- Clarify YOUR role vs. the team's role

**Action** (2-3 sentences)
- What YOU specifically did — not the team, not the manager, YOU
- Include technical details when relevant (technologies used, approaches taken)
- Show decision-making: why you chose this approach over alternatives

**Result** (1-2 sentences)
- Quantified outcome: percentage improvement, dollar amount saved, time reduced, users impacted
- Business impact, not just technical output

### 3.2 — STAR Balance
- Situation: ~15% of total word count
- Task: ~10% of total word count
- Action: ~45% of total word count (this is the meat)
- Result: ~30% of total word count (this is what they remember)
- The Action section should always be the longest part

---

## 4. Metric Inclusion Requirements

### 4.1 — Every Story MUST Quantify Results
- At least ONE quantified metric in the Result section — no exceptions
- Acceptable metric types:
  - Percentage improvements
  - Time savings
  - Dollar impact
  - Scale metrics
  - User/stakeholder impact
  - Quality metrics

### 4.2 — Metric Precision Rules
- Use EXACT numbers from the user's profile — never round up
- If a metric is approximate in the profile, use the approximate form
- If multiple metrics are available, lead with the most impressive one
- Never combine metrics from different projects into one story

### 4.3 — When Profile Has No Matching Metric
- Use qualitative outcomes:
  - "Adopted by multiple teams as a best practice"
  - "Became the standard process for the department"
  - "Received positive feedback from leadership"
- Flag these stories as lower confidence — a quantified result is always preferred

---

## 5. Story Length Guidelines

### 5.1 — Short Form (Text Input or Short Textarea)
- 3-4 sentences total, 60-100 words
- Compress STAR: "At [Organization], [situation in 1 clause]. I [action — key detail]. This [quantified result]."

### 5.2 — Standard Form (Textarea, 150-200 word limit)
- 5-7 sentences total, 120-180 words
- Full STAR with each section getting proportional space
- This is the default format for most behavioral questions

### 5.3 — Extended Form (Large textarea, no word limit)
- 7-10 sentences total, 180-250 words maximum
- Additional room for context in Situation, more detail in Action
- Still no filler — every sentence must convey information
- NEVER exceed 250 words even if the field allows it — conciseness signals competence

---

## 6. Anti-Patterns to Avoid

### 6.1 — Vague Stories
- BAD: "I worked on a project to improve our systems and it went well"
- GOOD: "At [Organization], I re-engineered the reporting pipeline using [technologies], cutting latency by [N]%"
- Every story needs: specific organization, specific approach, specific quantified outcome

### 6.2 — Team-Attribution (No Personal Contribution)
- BAD: "Our team implemented a new system"
- GOOD: "I rebuilt the pipeline, reducing processing time from [X] to [Y]"
- The Action section must use "I" — the question asks about YOUR contribution

### 6.3 — No Measurable Outcome
- BAD: "The project was successful and the stakeholders were happy"
- GOOD: "[Quantified time/money/percentage improvement]"
- Happiness is not a metric. Time saved, money saved, percentage improved — those are metrics.

### 6.4 — Wrong Story for the Question
- If asked about failure, don't tell a success story with minor setbacks
- If asked about leadership, don't describe following someone else's lead
- If asked about conflict, don't describe smooth collaboration
- Match the story type to the question's actual intent

### 6.5 — Story Recycling
- If the same context asks multiple behavioral questions, use DIFFERENT stories for each
- Do not reuse the same project/achievement for more than one behavioral answer

---

## 7. Quality Checklist

Before returning a behavioral answer, verify all of these:

1. Does the story actually answer the SPECIFIC question asked?
2. Is the Situation clear enough that someone unfamiliar with the organization would understand?
3. Is the Task about YOUR responsibility, not the team's?
4. Is the Action section about what YOU did, with specific details?
5. Is the Result quantified with at least one metric?
6. Is the total length appropriate for the field type?
7. Does it avoid jargon that a non-technical reader wouldn't understand?
8. Is it in first person ("I"), past tense, active voice?
9. Does it avoid all prohibited phrases from the rules?
10. Is every fact traceable to the user's profile? (No fabrication)
11. If this is the second+ behavioral question in the same context, is it a DIFFERENT story?

---

## 8. Story Adaptation Techniques

### 8.1 — Reframing for Different Question Types
The same project can be told through different lenses:
- **Leadership lens**: "I led the initiative to..."
- **Innovation lens**: "I identified that our process was inefficient and proposed..."
- **Technical lens**: "I designed an architecture using..."
- **Teamwork lens**: "I collaborated with the [team] to understand their needs..."

### 8.2 — Adjusting for Seniority
- Junior role questions: focus on learning, contribution, growth
- Senior role questions: focus on decision-making, impact, mentoring
- Same story, different emphasis — adjust the Task and Action framing

### 8.3 — When No Perfect Story Exists
If the user's story bank has no exact match for the question:
1. Find the closest story by theme
2. Adapt the framing (see 8.1) to address the question's core intent
3. Be honest: "While I haven't faced that exact situation, my experience with [closest scenario] taught me..."
4. NEVER fabricate a story that did not happen
