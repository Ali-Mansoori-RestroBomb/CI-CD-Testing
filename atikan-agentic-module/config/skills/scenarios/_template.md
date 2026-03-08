# Scenario Context Template

<!-- HOW TO USE THIS TEMPLATE:
     1. Copy this file and rename it to match your scenario (e.g., behavioral.md, cover_letter.md, interview_prep.md)
     2. Fill in each section with scenario-specific guidelines
     3. The agent loads the appropriate scenario file based on the task type
     4. Each scenario file provides rules, formats, and patterns for a specific type of interaction

     WHEN TO CREATE A NEW SCENARIO FILE:
     - When the agent handles a distinct type of task that has its own rules and patterns
     - When a task type requires specific formatting, structure, or decision logic
     - When you find yourself repeating the same instructions for a category of tasks

     NAMING CONVENTION:
     - Use lowercase with underscores: behavioral.md, cover_letter.md, interview_prep.md
     - One file per distinct scenario type

     COMMON SCENARIO TYPES:
     - behavioral.md — Behavioral/STAR question answering
     - cover_letter.md — Cover letter generation
     - interview_prep.md — Interview preparation and practice
     - outreach.md — Cold outreach and networking messages
     - resume_strategy.md — Resume tailoring strategies
     - compensation.md — Compensation negotiation
     - technical_depth.md — Technical deep-dive questions
-->

# {{SCENARIO_NAME}}

## 1. Purpose
<!-- What task does this scenario cover? When should the agent load this file? -->
This scenario is used when {{TRIGGER_CONDITION}}.

## 2. Structure / Format
<!-- Define the required output structure for this scenario.
     Include: sections, word counts, ordering rules, required elements. -->

### Required Structure
- **Section 1**: {{PURPOSE}} ({{WORD_COUNT}} words)
- **Section 2**: {{PURPOSE}} ({{WORD_COUNT}} words)
- **Section 3**: {{PURPOSE}} ({{WORD_COUNT}} words)

### Total: {{TOTAL_WORD_COUNT}} words, {{SECTION_COUNT}} sections

## 3. Decision Logic
<!-- Define how the agent selects content, tone, or approach for this scenario.
     Use if/then rules or decision trees. -->
```
IF {{CONDITION_1}}:
  -> {{ACTION_1}}
IF {{CONDITION_2}}:
  -> {{ACTION_2}}
DEFAULT:
  -> {{DEFAULT_ACTION}}
```

## 4. Quality Requirements
<!-- Define what makes a good output for this scenario.
     Include: must-have elements, formatting rules, anti-patterns. -->

### Must Include
- {{REQUIREMENT_1}}
- {{REQUIREMENT_2}}
- {{REQUIREMENT_3}}

### Must Avoid
- {{ANTI_PATTERN_1}}
- {{ANTI_PATTERN_2}}
- {{ANTI_PATTERN_3}}

## 5. Examples
<!-- Provide good and bad examples to calibrate the agent's output. -->

### Good Example
{{EXAMPLE_OF_CORRECT_OUTPUT}}

### Bad Example
{{EXAMPLE_OF_INCORRECT_OUTPUT}} — {{WHY_IT_IS_BAD}}

## 6. Checklist
<!-- Final verification checklist before the agent returns output for this scenario. -->
1. {{CHECK_1}}
2. {{CHECK_2}}
3. {{CHECK_3}}
