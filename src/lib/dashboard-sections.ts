export type DashboardGroup = "setup" | "ongoing";

export type SectionId =
  | "familyMembers"
  | "properties"
  | "trips"
  | "bankAccounts"
  | "digitalPaymentMethods"
  | "creditCards"
  | "importStatements"
  | "tasks"
  | "studiesAndClasses"
  | "subscriptions"
  | "donations"
  | "loans"
  | "events"
  | "insurancePolicies"
  | "savingsPolicies"
  | "cars"
  | "petrolFillups"
  | "jobs"
  | "upcomingRenewals"
  | "significantPurchases"
  | "medicalAppointments"
  | "privateClinic"
  | "reports";

export type SetupCounts = {
  familyMembers: number;
  properties: number;
  cars: number;
  jobs: number;
  bankAccounts: number;
  digitalPaymentMethods: number;
  creditCards: number;
};

export type DashboardSection = {
  id: SectionId;
  group: DashboardGroup;
  title: string;
  href: string;
  description: string;
  countKey?: keyof SetupCounts;
  countSuffix?: string;
};

export const DASHBOARD_SECTIONS: DashboardSection[] = [
  {
    id: "familyMembers",
    group: "setup",
    title: "Family Members",
    href: "/dashboard/family-members",
    description: "People in your household.",
    countKey: "familyMembers",
    countSuffix: "members",
  },
  {
    id: "properties",
    group: "setup",
    title: "Homes & Properties",
    href: "/dashboard/properties",
    description: "Homes/units and rental details.",
    countKey: "properties",
    countSuffix: "properties",
  },
  {
    id: "bankAccounts",
    group: "setup",
    title: "Bank accounts",
    href: "/dashboard/bank-accounts",
    description: "Where money moves in/out.",
    countKey: "bankAccounts",
    countSuffix: "accounts",
  },
  {
    id: "digitalPaymentMethods",
    group: "setup",
    title: "Digital payment methods",
    href: "/dashboard/digital-payment-methods",
    description: "Wallets and linked payment methods.",
    countKey: "digitalPaymentMethods",
    countSuffix: "methods",
  },
  {
    id: "creditCards",
    group: "setup",
    title: "Credit cards",
    href: "/dashboard/credit-cards",
    description: "Cards and settlement accounts.",
    countKey: "creditCards",
    countSuffix: "cards",
  },
  {
    id: "cars",
    group: "setup",
    title: "Cars",
    href: "/dashboard/cars",
    description: "Vehicles with services/licenses/insurance.",
    countKey: "cars",
    countSuffix: "cars",
  },
  {
    id: "petrolFillups",
    group: "ongoing",
    title: "Petrol",
    href: "/dashboard/petrol-fillups",
    description:
      "Log fill-ups from your phone: pick the car, odometer, litres, and amount paid.",
  },
  {
    id: "jobs",
    group: "setup",
    title: "Jobs",
    href: "/dashboard/jobs",
    description: "Employment history and payroll changes.",
    countKey: "jobs",
    countSuffix: "jobs",
  },

  {
    id: "trips",
    group: "ongoing",
    title: "Trips",
    href: "/dashboard/trips",
    description: "Track business trips and linked expenses.",
  },
  {
    id: "importStatements",
    group: "ongoing",
    title: "Import statements",
    href: "/dashboard/import",
    description: "Upload statements and review transactions.",
  },
  {
    id: "tasks",
    group: "ongoing",
    title: "Tasks",
    href: "/dashboard/tasks",
    description: "Create and track tasks.",
  },
  {
    id: "studiesAndClasses",
    group: "ongoing",
    title: "Studies & Classes",
    href: "/dashboard/studies-and-classes",
    description: "Track studies/classes per family member with expected costs.",
  },
  {
    id: "subscriptions",
    group: "ongoing",
    title: "Subscriptions",
    href: "/dashboard/subscriptions",
    description: "Recurring subscriptions, renewal dates, and payments.",
  },
  {
    id: "donations",
    group: "ongoing",
    title: "Donations",
    href: "/dashboard/donations",
    description: "Log gifts and ongoing commitments.",
  },
  {
    id: "loans",
    group: "ongoing",
    title: "Loans",
    href: "/dashboard/loans",
    description: "Mortgages and loans with repayment schedule and maturity.",
  },
  {
    id: "events",
    group: "ongoing",
    title: "Events",
    href: "/dashboard/events",
    description: "Dated notes you choose to report, linked to a loan, asset, or other record.",
  },
  {
    id: "insurancePolicies",
    group: "ongoing",
    title: "Insurance policies",
    href: "/dashboard/insurance-policies",
    description: "Car, health, home, life, and other insurance with premiums and renewal dates.",
  },
  {
    id: "savingsPolicies",
    group: "ongoing",
    title: "Savings policies",
    href: "/dashboard/savings-policies",
    description: "Long-term savings and investment plans: balances, contributions, maturity and renewals.",
  },
  {
    id: "upcomingRenewals",
    group: "ongoing",
    title: "Upcoming Renewals & Deadlines",
    href: "/dashboard/upcoming-renewals",
    description: "See upcoming renewals and expirations across your data.",
  },
  {
    id: "significantPurchases",
    group: "ongoing",
    title: "Significant purchases",
    href: "/dashboard/significant-purchases",
    description: "Track major purchases and warranty expiry.",
  },
  {
    id: "medicalAppointments",
    group: "ongoing",
    title: "Medical appointments",
    href: "/dashboard/medical-appointments",
    description: "Log visits, reimbursements, and payment methods.",
  },
  {
    id: "privateClinic",
    group: "ongoing",
    title: "Clinic",
    href: "/dashboard/private-clinic",
    description: "Clients, treatments, receipts, appointments, and clinic expenses.",
  },
  {
    id: "reports",
    group: "ongoing",
    title: "Reports",
    href: "/dashboard/reports",
    description: "P&L and reports will appear here as we build them.",
  },
];

const HE_TRANSLATIONS: Record<SectionId, { title: string; description: string; countSuffix?: string }> = {
  familyMembers: { title: "בני משפחה", description: "אנשים במשק הבית.", countSuffix: "בני משפחה" },
  properties: { title: "בתים ונכסים", description: "נכסים ופרטי שכירות.", countSuffix: "נכסים" },
  trips: { title: "נסיעות", description: "מעקב אחר נסיעות והוצאות קשורות." },
  bankAccounts: { title: "חשבונות בנק", description: "איפה כסף נכנס ויוצא.", countSuffix: "חשבונות" },
  digitalPaymentMethods: { title: "אמצעי תשלום דיגיטליים", description: "ארנקים ואמצעי תשלום מקושרים.", countSuffix: "אמצעים" },
  creditCards: { title: "כרטיסי אשראי", description: "כרטיסים וחשבונות חיוב.", countSuffix: "כרטיסים" },
  importStatements: { title: "יבוא דפי חשבון", description: "העלאת קבצים ובדיקת תנועות." },
  tasks: { title: "משימות", description: "יצירה ומעקב אחר משימות." },
  studiesAndClasses: { title: "לימודים וחוגים", description: "מעקב לפי בן משפחה ועלויות צפויות." },
  subscriptions: { title: "מנויים", description: "מנויים חוזרים, תאריכי חידוש ותשלומים." },
  donations: { title: "תרומות", description: "ניהול תרומות חד פעמיות ומתמשכות." },
  loans: { title: "הלוואות", description: "משכנתאות והלוואות כולל מועדי החזר." },
  events: { title: "אירועים", description: "אירועים שבחרתם לדווח, מקושרים להלוואה, נכס או רשומה אחרת." },
  insurancePolicies: {
    title: "פוליסות ביטוח",
    description: "ביטוח רכב, בריאות, דירה, חיים ועוד — פרמיות ותאריכי חידוש.",
  },
  savingsPolicies: {
    title: "חסכונות וחיסכון ארוך טווח",
    description: "תוכניות חיסכון והשקעה: יתרות, הפקדות חודשיות, מועדי פרעון וחידוש.",
  },
  cars: { title: "רכבים", description: "רכבים כולל טיפולים, רישוי וביטוח.", countSuffix: "רכבים" },
  petrolFillups: { title: "תדלוקים", description: "רישום תדלוקים: רכב, קילומטראז', ליטרים וסכום." },
  jobs: { title: "משרות", description: "היסטוריית עבודה ושינויי שכר.", countSuffix: "משרות" },
  upcomingRenewals: { title: "חידושים ותוקפים קרובים", description: "צפייה בכל החידושים והפגות התוקף הקרובים." },
  significantPurchases: { title: "רכישות גדולות", description: "מעקב אחר רכישות משמעותיות ותוקף אחריות." },
  medicalAppointments: { title: "תורים רפואיים", description: "רישום ביקורים, החזרים ואמצעי תשלום." },
  privateClinic: { title: "קליניקה", description: "לקוחות, טיפולים, קבלות, תורים והוצאות קליניקה." },
  reports: { title: "דוחות", description: "רווח והפסד ודוחות נוספים." },
};

export function getDashboardSections(language: "en" | "he"): DashboardSection[] {
  if (language === "en") return DASHBOARD_SECTIONS;
  return DASHBOARD_SECTIONS.map((section) => {
    const tr = HE_TRANSLATIONS[section.id];
    return {
      ...section,
      title: tr.title,
      description: tr.description,
      countSuffix: tr.countSuffix ?? section.countSuffix,
    };
  });
}
