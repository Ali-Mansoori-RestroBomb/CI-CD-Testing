/**
 * The privacy policy and the terms.
 *
 * Moved out of the page files so both routes share one layout and the text is
 * editable without touching JSX.
 *
 * Restructured rather than rewritten from scratch — the substance is what was
 * already published. What has been added is the material that was missing and
 * that a restaurant owner would reasonably expect to find:
 *
 *   - Who is responsible for the diner's data. Under the DPDP Act the
 *     restaurant is the data fiduciary for its own customers and we process on
 *     their behalf. The old policy did not distinguish the two at all, which
 *     read as though we owned every diner record on the platform.
 *   - How long anything is kept, and what happens on the way out.
 *   - That the customer list is exportable and the restaurant's to take —
 *     which is a promise made all over the marketing pages and was nowhere in
 *     the policy that would actually govern it.
 *   - Which third parties are involved at all, by category.
 *
 * These are not lawyer-drafted. They are an honest description of what the
 * product does, written to be reviewed by someone qualified before anyone
 * relies on them in a dispute.
 */

/** ISO date. Shown on both pages; bump it whenever the text below changes. */
export const LEGAL_UPDATED = '2026-08-16';

export const PRIVACY = {
  slug: 'privacy',
  title: 'Privacy',
  intro:
    'What we collect, why, and what happens to it. Two kinds of information run through this platform and they are governed differently, so the distinction is drawn early rather than buried.',
  sections: [
    {
      h: 'Two kinds of data, two different answers',
      p: [
        'The first kind is yours: your name, your email and phone number, your restaurant’s name and city, your billing details, and the account you sign in with. We are responsible for that.',
        'The second kind is your customers’: the name and phone number a diner leaves when they order, their order history, their reviews. Under India’s Digital Personal Data Protection Act, your restaurant is the data fiduciary for those records — they are your relationship and your responsibility — and we process them on your instructions as the platform you chose to run them on. We do not market to your diners, and we do not sell or rent that data to anybody.',
      ],
    },
    {
      h: 'What we collect about you',
      p: [
        'What you give us when you ask for a demo or sign up: name, email, phone, restaurant name and city, and anything else you type into the form.',
        'What the product needs to work: your menu, your orders, your staff accounts, your stock, and the settings you configure.',
        'What every website collects: pages visited, approximate location from your IP address, browser and device type. We use this to see which parts of the site are read and which are not.',
      ],
    },
    {
      h: 'What we collect about your customers',
      p: [
        'Name and phone number where the ordering flow asks for them, the contents of the order, the table or channel it came from, any note or review they left, and the delivery address on a delivery order.',
        'Nothing is collected from a diner that your own ordering flow does not ask them for. If you turn customer capture off, it is not captured.',
      ],
    },
    {
      h: 'What we do with it',
      p: [
        'Run the service: take orders, print tickets, settle bills, hold your stock, and produce your reports.',
        'Reach you: order alerts, service notices, billing, and answering you when you write in.',
        'Improve the product: aggregated, de-identified usage — how often a screen is opened, where a flow is abandoned. Not your customer records.',
        'Meet legal obligations: tax records, GST invoicing, and anything a lawful request requires of us.',
      ],
    },
    {
      h: 'Who else sees it',
      p: [
        'Our hosting and database providers, who store it. Our email and messaging providers, when a bill or a notification goes out. Your payment gateway, when you connect one — payments settle to your account, not through us. An AI provider, where a brain feature you have switched on sends it a question.',
        'Each of those sees only what its job needs. None of them is permitted to use your data for their own purposes. We do not sell personal data to anyone, and there is no arrangement under which any advertiser receives it.',
      ],
    },
    {
      h: 'How long it is kept',
      p: [
        'Operational records — orders, bills, stock movements — are kept for as long as your account is open, because your own reporting and your tax obligations depend on them.',
        'If you close your account, export what you want first: menu, orders, customers and stock are all exportable at any time and they are yours. We remove your data within ninety days of closure except where we are required to retain financial records for longer.',
      ],
    },
    {
      h: 'Your rights',
      p: [
        'You can ask us what we hold about you, correct it, or have it deleted where the law allows. Write in and a person will handle it — there is no form to find.',
        'A diner who wants their record removed should ask the restaurant they gave it to. If they come to us, we will pass the request on to you and help you action it, because it is your record to remove.',
      ],
    },
    {
      h: 'Security',
      p: [
        'Access to production data is limited to the people who need it to run the service. Third-party access tokens and payment credentials are encrypted at rest. Traffic between your browser and us is encrypted in transit.',
        'No system is beyond compromise, and anyone who tells you otherwise is selling something. If we ever have a breach that affects you, you will hear it from us.',
      ],
    },
    {
      h: 'Changes, and how to reach us',
      p: [
        'If this policy changes materially we will say so rather than quietly change the date. The date at the top is the last time the text below was edited.',
        'For anything on this page, use the form on this site and say it is a privacy question. It reaches a person.',
      ],
    },
  ],
};

export const TERMS = {
  slug: 'terms',
  title: 'Terms',
  intro:
    'The agreement between your restaurant and us. Written to be read once, in the order the questions actually come up.',
  sections: [
    {
      h: 'What you are agreeing to',
      p: [
        'Using this website or the platform means these terms apply. If you do not agree with them, do not use the service — and tell us which part, because we would rather fix it than lose you to a paragraph.',
      ],
    },
    {
      h: 'What we provide',
      p: [
        'Software, delivered over the internet, for running a restaurant: ordering, billing, the kitchen display, inventory, analytics and the features listed on your plan.',
        'We add to it and change it. If we remove something you rely on, we will give you reasonable notice rather than discovering it with you.',
      ],
    },
    {
      h: 'Your account',
      p: [
        'Keep your credentials to yourself and to the staff you intend to have them. What happens under your account is treated as done by you, which is why roles exist — give each person the access their job needs and no more.',
        'Use the service lawfully. Do not attempt to reach systems or accounts that are not yours.',
      ],
    },
    {
      h: 'Paying for it',
      p: [
        'Prices are the ones published on the pricing page, charged per outlet. Plans are monthly unless you choose to pay for a year, in which case the yearly price is ten times the monthly one.',
        'If we change a price, existing customers get notice before it applies to them. Nothing renews at a higher number without being told first.',
        'Refunds are handled case by case and in good faith. If the service did not do what we said it does, say so.',
      ],
    },
    {
      h: 'Your data, and leaving',
      p: [
        'Your menu, your orders, your customers and your stock are yours. You can export them at any time, and you can export them on the way out.',
        'You can cancel whenever you like. Cancellation stops the next renewal; access continues to the end of the period you have paid for.',
        'We can suspend an account for non-payment or for a breach of these terms, and we will tell you why before we do it unless we are legally unable to.',
      ],
    },
    {
      h: 'What belongs to whom',
      p: [
        'The platform, its code, its design and its name are ours. Your content — your menu, your photographs, your data — remains yours, and using our service does not give us a claim on it beyond what running the service requires.',
      ],
    },
    {
      h: 'The limits of what we promise',
      p: [
        'We work hard to keep this running and we do not guarantee it will never stop. Where the law allows us to limit liability, our total liability for any claim is capped at what you paid us in the twelve months before it, and we are not liable for indirect or consequential loss.',
        'Nothing here removes a right you have under Indian consumer law. Where these terms and the law disagree, the law wins.',
      ],
    },
    {
      h: 'Where a dispute is settled',
      p: [
        'These terms are governed by Indian law, and the courts of Mumbai, Maharashtra have jurisdiction.',
        'Before that, talk to us. Almost everything is a misunderstanding that a phone call resolves.',
      ],
    },
  ],
};
