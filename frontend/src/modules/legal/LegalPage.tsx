import React, { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';

/*
 * Privacy Policy (/privacy) and Terms & Conditions (/terms). Open to everyone, no sign-in needed.
 * Linked from the sign-in screens and church setup.
 *
 * ⚠️ Before publishing, set OWNER to the registered name of whoever runs Open Church and make sure
 * CONTACT is a mailbox someone reads.
 */
export const LEGAL_UPDATED = '9 December 2026';
const OWNER = 'the Open Church team';
const CONTACT = 'privacy@openchurch.tech';

/** A paragraph, optionally starting with a bold lead-in. */
type Para = string | [lead: string, text: string];
type Section = { title: string; paras: Para[] };

const PRIVACY: Section[] = [
  {
    title: 'Who we are',
    paras: [
      `Open Church is a church management app at openchurch.tech, run by ${OWNER} in Kampala, Uganda (“we”, “us”).`,
      'Each church that uses Open Church decides what information it keeps about its members and why. For that information the church is the data controller and we process it on the church’s behalf. For your own sign-in account, we are the controller.',
    ],
  },
  {
    title: 'What we collect',
    paras: [
      ['Your account:', 'your name, email address and profile photo from Google when you sign in, your role and department, and when you last signed in.'],
      ['Church records your church enters:', 'members’ names, phone numbers, gender, area of residence, birthday (day and month only), bacenta or campus, service attendance, follow-up and reach-out notes, first-timer and salvation records, discipleship classes and serving-team records.'],
      ['Children’s ministry:', 'a child’s name, age group, parent or guardian, and check-in records.'],
      ['Giving and money:', 'partnership pledges and payments, BENMP pledges and payments, tithe and offertory totals, other income, expenses, requisitions and receipts.'],
      ['Technical information:', 'your device and browser type and records of changes made in the app, used to keep it working and secure. We do not use advertising or tracking cookies.'],
    ],
  },
  {
    title: 'Sensitive information',
    paras: [
      'Church membership can reveal a person’s religious beliefs, and giving records are financial information. Uganda’s Data Protection and Privacy Act, 2019 treats these as special personal data. We only process them to run the church’s ministry and administration, and access is limited to the people who need it.',
    ],
  },
  {
    title: 'How we use information',
    paras: [
      'To let your church record attendance, giving and follow-up, run its departments, approve requisitions and produce reports.',
      'To sign you in and show you only the work that belongs to your role.',
      'To send service messages such as invitations, reminders and notices about your account or your church’s subscription.',
      'To keep the app secure, fix problems and improve it.',
      'We never sell personal information and we never use it for advertising.',
    ],
  },
  {
    title: 'Who can see it',
    paras: [
      'Inside your church, people see what their role needs: for example Finance sees money records, Tele Pastoring sees follow-up and BENMP, and the church Administrator can see the church’s records.',
      'The 1000 Micro Church Network Council can see summaries and subscription details for the churches it oversees.',
      'We use trusted service providers to run the app: Supabase (database and sign-in), Render (app server), Vercel (website hosting), Google (sign-in) and our mobile-money payment provider for subscription payments. They only process information to provide their service to us.',
      'We disclose information if the law requires it.',
    ],
  },
  {
    title: 'Where it is stored',
    paras: [
      'Our service providers store information on secure servers that may be outside Uganda. By using Open Church you agree to this transfer. We choose providers that protect information to a standard at least equal to Uganda’s law.',
    ],
  },
  {
    title: 'How long we keep it',
    paras: [
      'We keep church records for as long as the church uses Open Church. If a church stops using the app, we delete its records within 90 days unless the church asks us to export them first or the law requires us to keep them longer.',
    ],
  },
  {
    title: 'How we protect it',
    paras: [
      'Information is sent over encrypted connections. Each church’s records are kept separate from every other church’s, and edits to money records are logged with who made them and when. No system is perfectly secure; if a breach affects your information we will tell your church and the Personal Data Protection Office as the law requires.',
    ],
  },
  {
    title: 'Your rights',
    paras: [
      `You can ask to see the information held about you, to correct it, or to have it deleted, and you can object to how it is used. Ask your church administrator first, since your church controls its records, or write to us at ${CONTACT}.`,
      'If you are not satisfied, you can complain to the Personal Data Protection Office (PDPO) under the National Information Technology Authority – Uganda (pdpo.go.ug).',
    ],
  },
  {
    title: 'Children',
    paras: [
      'Open Church accounts are for adults serving in their church. Children do not sign in. Children’s ministry records are entered by the church with a parent’s or guardian’s knowledge and are only visible to the people who run that ministry.',
    ],
  },
  {
    title: 'Changes to this policy',
    paras: ['If we change this policy we will update the date at the top and tell church administrators about important changes.'],
  },
  { title: 'Contact us', paras: [`Questions about privacy: ${CONTACT}.`] },
];

const TERMS: Section[] = [
  {
    title: 'About these terms',
    paras: [
      `These terms are an agreement between you and ${OWNER}, who run Open Church (openchurch.tech). By signing in you agree to them. If you use Open Church on behalf of a church, you confirm you have the church’s permission.`,
    ],
  },
  {
    title: 'Your account',
    paras: [
      'You sign in with the Google account your church registered for you. Keep it secure and don’t share it. You are responsible for what is done with your account. Tell your church administrator straight away if you think someone else has used it.',
      'Your church administrator decides your role and can change or remove your access at any time.',
    ],
  },
  {
    title: 'Using Open Church properly',
    paras: [
      'Use Open Church only for your church’s ministry and administration.',
      'Only enter information you are allowed to record, keep it accurate, and treat members’ details with respect and confidentiality.',
      'Do not try to see records your role doesn’t allow, break or overload the app, copy it, or use it for anything unlawful.',
    ],
  },
  {
    title: 'Church records and money',
    paras: [
      'Your church owns the records it enters. We look after them as described in our Privacy Policy.',
      'Open Church helps churches record and report money. It does not hold, move or bank any money. Each church is responsible for checking its own records, receipts and accounts.',
    ],
  },
  {
    title: 'Subscription and free trial',
    paras: [
      'Every new church gets a 7-day free trial with all departments and unlimited users. No payment is needed to start.',
      'After the trial, each church pays the monthly fee shown in Administration → Subscription (UGX 50,000 a month for the whole church, not per user), by MTN Mobile Money, Airtel Money or bank transfer.',
      'If a payment is overdue, access pauses until it is paid. Your church’s records are kept safe while access is paused. Payments already made are not refunded unless the law requires it. There is no lock-in contract.',
    ],
  },
  {
    title: 'Availability and changes',
    paras: [
      'We work to keep Open Church available and accurate, but we can’t promise it will always be free of errors or interruptions. We may update or improve features. We will tell church administrators before any change that affects how they use the app.',
    ],
  },
  {
    title: 'Limit of liability',
    paras: [
      'Open Church is provided “as is”. To the extent the law allows, we are not responsible for indirect losses or for decisions made using information in the app. Nothing in these terms limits rights you have under Ugandan law that cannot be excluded.',
    ],
  },
  {
    title: 'Ending use',
    paras: [
      'Your church can stop using Open Church at any time and ask for an export of its records. We may suspend an account that breaks these terms or puts other users at risk.',
    ],
  },
  {
    title: 'Law',
    paras: ['These terms are governed by the laws of the Republic of Uganda, and the courts of Uganda will settle any dispute that cannot be resolved together.'],
  },
  {
    title: 'Changes and contact',
    paras: [`If we change these terms we will update the date at the top and tell church administrators. Questions: ${CONTACT}.`],
  },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const LegalPage: React.FC = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isPrivacy = pathname === '/privacy';
  const title = isPrivacy ? 'Privacy Policy' : 'Terms & Conditions';
  const intro = isPrivacy
    ? 'How Open Church collects, uses and protects your information and the church records you keep in it.'
    : 'The rules for using Open Church. Please read them with our Privacy Policy.';
  const sections = isPrivacy ? PRIVACY : TERMS;

  useEffect(() => {
    document.title = `${title} · Open Church`;
    window.scrollTo(0, 0);
  }, [title]);

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="min-h-[100dvh] bg-white text-church-text">
      <header className="sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-church-line">
        <div className="max-w-[1120px] mx-auto flex items-center gap-3 px-5 md:px-8 h-16">
          <button
            type="button"
            aria-label="Back"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/login'))}
            className="oc-press w-10 h-10 rounded-[12px] bg-church-canvas flex items-center justify-center"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <img src="/logo.jpg" alt="" className="w-8 h-8 rounded-full object-cover" />
          <span className="flex-1 font-display text-[17px] font-bold">Open Church</span>
          <nav className="hidden md:flex items-center gap-5 text-sm font-semibold">
            <Link to="/privacy" className={isPrivacy ? 'text-church-text' : 'text-church-muted hover:text-church-text'}>
              Privacy
            </Link>
            <Link to="/terms" className={!isPrivacy ? 'text-church-text' : 'text-church-muted hover:text-church-text'}>
              Terms
            </Link>
          </nav>
          <Link to="/login" className="h-10 px-4 rounded-xl bg-church-forest text-white text-sm font-semibold inline-flex items-center">
            Sign in
          </Link>
        </div>
      </header>

      <div className="max-w-[1120px] mx-auto px-5 md:px-8 py-8 md:py-12 flex gap-16">
        <aside className="hidden lg:flex flex-col gap-1 w-[240px] shrink-0 sticky top-24 self-start">
          <span className="oc-sub font-semibold mb-1.5">On this page</span>
          {sections.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => jump(slug(s.title))}
              className="text-left px-2.5 py-1.5 rounded-[10px] text-sm text-[#2E3A31] hover:bg-church-canvas"
            >
              {i + 1}. {s.title}
            </button>
          ))}
        </aside>

        <article className="flex-1 min-w-0 max-w-[720px] flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h1 className="m-0 font-display text-[30px] md:text-[44px] font-bold leading-[1.08] tracking-[-0.02em]">{title}</h1>
            <span className="oc-sub">Last updated {LEGAL_UPDATED}</span>
            <p className="m-0 mt-1.5 text-[15px] md:text-[17px] leading-relaxed text-church-muted">{intro}</p>
          </div>

          <nav aria-label="Contents" className="flex flex-wrap gap-1.5 lg:hidden">
            {sections.map((s) => (
              <button
                key={s.title}
                type="button"
                onClick={() => jump(slug(s.title))}
                className="px-2.5 py-1.5 rounded-full bg-church-canvas text-xs font-semibold"
              >
                {s.title}
              </button>
            ))}
          </nav>

          {sections.map((s, i) => (
            <section key={s.title} id={slug(s.title)} className="scroll-mt-24 flex flex-col gap-2 pt-5 border-t border-church-line">
              <h2 className="m-0 font-display text-lg md:text-[19px] font-bold leading-snug">
                <span className="text-church-pos mr-1.5">{i + 1}.</span>
                {s.title}
              </h2>
              {s.paras.map((p, j) =>
                Array.isArray(p) ? (
                  <p key={j} className="m-0 text-[15px] md:text-base leading-relaxed text-[#2E3A31]">
                    <b>{p[0]}</b> {p[1]}
                  </p>
                ) : (
                  <p key={j} className="m-0 text-[15px] md:text-base leading-relaxed text-[#2E3A31]">
                    {p}
                  </p>
                )
              )}
            </section>
          ))}

          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-5 rounded-[20px] bg-[#F6F7F3]">
            <span className="text-[15px]">
              Questions? Write to <b>{CONTACT}</b> or ask your church administrator.
            </span>
            <Link to={isPrivacy ? '/terms' : '/privacy'} className="text-[15px] font-semibold text-church-pos whitespace-nowrap">
              Read our {isPrivacy ? 'Terms & Conditions' : 'Privacy Policy'} →
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
};
