import React from 'react';
import { ArrowLeft, Compass, FileText, ShieldCheck } from 'lucide-react';

interface LegalDocumentPageProps {
  mode: 'privacy' | 'terms';
  onBackHome: () => void;
  onNavigate: (path: '/' | '/privacy' | '/terms') => void;
}

export const LegalDocumentPage: React.FC<LegalDocumentPageProps> = ({
  mode,
  onBackHome,
  onNavigate,
}) => {
  const isPrivacy = mode === 'privacy';

  return (
    <div className="min-h-screen bg-[#F7F9F4] text-[#0F1F14] flex flex-col">
      <header className="bg-[#0C3B1A] text-white border-b border-[#166B1A]/40">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBackHome();
            }}
            className="flex items-center gap-2.5 text-sm sm:text-base font-bold text-white whitespace-nowrap shrink-0"
          >
            <img
              src="/logo.png"
              alt="Office of the City Agriculturist Seal"
              className="w-8 h-8 rounded-full object-cover ring-1 ring-[#F0B418]"
            />
            <span>OCA Fieldwork App</span>
          </a>

          <nav
            aria-label="Legal navigation"
            className="hidden sm:flex items-center gap-6 text-xs font-medium text-[#D6E8D7]"
          >
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy');
              }}
              className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                isPrivacy ? 'text-[#F0B418] underline underline-offset-4' : ''
              }`}
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms');
              }}
              className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                !isPrivacy ? 'text-[#F0B418] underline underline-offset-4' : ''
              }`}
            >
              Terms of Use
            </a>
          </nav>

          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F0B418] text-[#0F1F14] text-xs font-semibold hover:bg-[#ffc94d] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to App
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <div className="bg-white border border-[#CBDAC7] rounded-2xl p-6 sm:p-10 space-y-8">
          <div className="border-b border-[#E3ECE0] pb-6 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#166B1A]">
              {isPrivacy ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <FileText className="w-4 h-4 shrink-0" />
              )}
              <span>Office of the City Agriculturist · Maasin City, Southern Leyte</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0F1F14] tracking-tight">
              {isPrivacy ? 'Privacy Policy' : 'Terms of Use'}
            </h1>
            <p className="text-xs text-slate-500">
              Effective Date: December 2026 · Applies to the Field Worker Mobile App and Admin Web Portal
            </p>
          </div>

          {isPrivacy ? (
            <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  1. Information We Collect
                </h2>
                <p>
                  To verify agricultural field operations across all 70 barangays of Maasin City, the Office of the City Agriculturist Fieldwork APP collects only information necessary for official service reporting:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Account &amp; Profile Details:</strong> Verified Google account email, user ID, full name, Employee ID, designation, contact number, optional profile portrait, assigned office/program, and assigned barangay coverage.
                  </li>
                  <li>
                    <strong>Field Work Plans &amp; Activity Logs:</strong> Scheduled field dates, Time In / Time Out windows, selected barangay, activity category, field notes, and administrative verification status.
                  </li>
                  <li>
                    <strong>Location &amp; Photo Evidence:</strong> Device GPS coordinates, GPS horizontal accuracy reading (target ≤ ±5 m), capture timestamp, and compressed JPEG field photographs stamped with those details.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  2. Purpose of Processing (Data Privacy Act Compliance)
                </h2>
                <p>
                  All collected information is processed solely for public agricultural extension monitoring, attendance and Field Work Activities (DTR) compilation, office-based record segregation, and administrative auditability under the principles of the Philippine Data Privacy Act of 2012 (Republic Act No. 10173).
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  3. Cookies, Local Offline Storage &amp; Security
                </h2>
                <p>
                  We do <strong>not</strong> use advertising, behavioral profiling, or third-party marketing cookies. All traffic runs over HTTPS encryption, and the app uses Firebase Authentication session tokens alongside browser local storage and IndexedDB strictly to cache your session and queue field reports when working in zero-signal barangays.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  4. Data Access &amp; Retention
                </h2>
                <p>
                  Field workers may access only their own registration profile, work plans, and submitted activities. Authorized Office of the City Agriculturist administrators review and verify submissions, assign offices, and export official reports. Administrative updates are recorded in immutable audit logs, and personal data is never sold or shared with commercial third parties.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  5. Your Rights &amp; Contact
                </h2>
                <p>
                  Personnel may update their contact number and profile portrait directly inside the Worker App, or request corrections to official employment records, office assignments, or account deactivation through the Office of the City Agriculturist, Maasin City, Southern Leyte.
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  1. Authorized Official Use
                </h2>
                <p>
                  The Office of the City Agriculturist Fieldwork APP is provided exclusively for authorized field personnel, agricultural technicians, and administrators of Maasin City, Southern Leyte to plan, document, and verify official field operations.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  2. Registration &amp; Office Assignment
                </h2>
                <p>
                  New registrants must authenticate with a verified Google account and submit accurate employee details. Accounts remain pending until approved by an administrator, who assigns the worker&apos;s official Office/Program for data segregation.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  3. Accurate GPS &amp; Photo Documentation
                </h2>
                <p>
                  Field personnel agree to capture genuine on-site photographs with live GPS verification (within ±5 m accuracy) and truthful field notes. Activities flagged by administrators during review are automatically excluded from official Daily Time Record (DTR) / Field Work Activities printouts until resolved.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  4. Offline Queuing &amp; Timely Syncing
                </h2>
                <p>
                  When logging field activities in areas without cellular coverage, entries are stored locally on the worker&apos;s device. Users are responsible for reconnecting to the internet so queued entries and work plans upload to the cloud prior to monthly reporting cutoffs.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-[#0F1F14]">
                  5. Account Suspension &amp; Policy Updates
                </h2>
                <p>
                  The system administrator reserves the right to suspend accounts for unauthorized use, falsified submissions, or personnel reassignment. Continued use of the application constitutes acceptance of these Terms of Use and the accompanying Privacy Policy.
                </p>
              </section>
            </div>
          )}

          <div className="pt-4 border-t border-[#E3ECE0] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('/privacy')}
                className="underline underline-offset-4 hover:text-[#166B1A] cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/terms')}
                className="underline underline-offset-4 hover:text-[#166B1A] cursor-pointer"
              >
                Terms of Use
              </button>
            </div>
            <button
              type="button"
              onClick={onBackHome}
              className="font-semibold text-[#166B1A] hover:underline cursor-pointer"
            >
              Return to Home
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};

interface NotFoundPageProps {
  pathname: string;
  onGoHome: () => void;
  onNavigate: (path: '/' | '/privacy' | '/terms') => void;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({
  pathname,
  onGoHome,
  onNavigate,
}) => {
  return (
    <div className="min-h-screen bg-[#F7F9F4] text-[#0F1F14] flex flex-col">
      <header className="bg-[#0C3B1A] text-white border-b border-[#166B1A]/40">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onGoHome();
            }}
            className="flex items-center gap-2.5 text-sm sm:text-base font-bold text-white whitespace-nowrap shrink-0"
          >
            <img
              src="/logo.png"
              alt="Office of the City Agriculturist Seal"
              className="w-8 h-8 rounded-full object-cover ring-1 ring-[#F0B418]"
            />
            <span>OCA Fieldwork App</span>
          </a>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="max-w-lg w-full bg-white border border-[#CBDAC7] rounded-2xl p-8 sm:p-10 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#EFF7EF] border border-[#BBD9BC] text-[#166B1A] flex items-center justify-center mx-auto">
            <Compass className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-[#166B1A] tabular-nums">
              Error 404 · Page Not Found
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0F1F14]">
              We couldn&apos;t find that page
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              The address <span className="font-mono text-xs bg-[#F5F9F2] px-2 py-0.5 rounded border border-[#CBDAC7] text-[#145318] break-all">{pathname}</span> does not match an active portal route.
            </p>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={onGoHome}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-[#166B1A] text-white text-sm font-semibold hover:bg-[#145318] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Return to Fieldwork App
            </button>
          </div>

          <div className="pt-4 border-t border-[#E3ECE0] flex items-center justify-center gap-5 text-xs text-slate-600">
            <button
              type="button"
              onClick={() => onNavigate('/privacy')}
              className="hover:text-[#166B1A] underline underline-offset-4 cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/terms')}
              className="hover:text-[#166B1A] underline underline-offset-4 cursor-pointer"
            >
              Terms of Use
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
