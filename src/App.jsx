

import { lazy, Suspense } from "react"
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom"
import "./index.css"

// --- Page Imports ---
import LoginPage from "./systems/checklist/pages/LoginPage"
const AdminDashboard = lazy(() => import("./systems/checklist/pages/admin/Dashboard"))
const PortalDashboard = lazy(() => import("./systems/checklist/pages/admin/PortalDashboard"))
const PcDashboard = lazy(() => import("./systems/pc/pages/PcDashboard"))
const PcStagePage = lazy(() => import("./systems/pc/pages/PcStagePage"))
const AdminAssignTask = lazy(() => import("./systems/checklist/pages/admin/AssignTask"))
const ChecklistTask = lazy(() => import("./systems/checklist/pages/admin/ChecklistTask"))     // New
const EATask = lazy(() => import("./systems/checklist/pages/admin/EATask"))                   // New
const CalendarPage = lazy(() => import("./systems/checklist/pages/admin/CalendarPage"))       // New
const QuickTask = lazy(() => import("./systems/checklist/pages/QuickTask"))
const Demo = lazy(() => import("./systems/checklist/pages/user/Demo"))
const Setting = lazy(() => import("./systems/checklist/pages/Setting"))
const GlobalSettings = lazy(() => import("./systems/checklist/pages/GlobalSettings"))
const MisReport = lazy(() => import("./systems/checklist/pages/MisReport"))
const InventoryPage = lazy(() => import("./systems/inventory/pages/InventoryPage"))
const PurchasePage = lazy(() => import("./systems/purchase/pages/PurchasePage"))
const PurchaseReturnPage = lazy(() => import("./systems/purchaseReturn/pages/PurchaseReturnPage"))
const QuotationPublicPage = lazy(() => import("./systems/purchase/pages/QuotationPublicPage"))
const ChatInboxPage = lazy(() => import("./systems/whatsappDash/pages/ChatInboxPage"))
const BroadcastSchedulerPage = lazy(() => import("./systems/whatsappDash/pages/BroadcastSchedulerPage"))
const OrderDeliveryPage = lazy(() => import("./systems/orderDelivery/pages/OrderDeliveryPage"))
const OrderReturnPage = lazy(() => import("./systems/orderReturn/pages/OrderReturnPage"))

// --- Query System Imports ---
const QueryFormPage = lazy(() => import("./systems/query/pages/QueryFormPage"))
const QueryTrackerPage = lazy(() => import("./systems/query/pages/QueryTrackerPage"))

// --- MIS (Management Information System) Imports ---
const MisDashboardPage = lazy(() => import("./systems/mis/pages/MisDashboardPage"))
const MisHistoryCommitmentPage = lazy(() => import("./systems/mis/pages/MisHistoryCommitmentPage"))
const MisKpiKraPage = lazy(() => import("./systems/mis/pages/MisKpiKraPage"))

// --- Leads System Imports ---
const LeadsDashboard = lazy(() => import("./systems/leads/pages/Dashboard"))
const NewLeadPage = lazy(() => import("./systems/leads/pages/NewLead"))
const ContactsPage = lazy(() => import("./systems/leads/pages/Contacts"))
const FollowupTrackerPage = lazy(() => import("./systems/leads/pages/FollowupTracker"))
const LeadsNewFollowUpPage = lazy(() => import("./systems/leads/pages/NewFollowUp"))
const LeadsQuotationPage = lazy(() => import("./systems/leads/pages/Quotation"))
const RequestQuotationPage = lazy(() => import("./systems/leads/pages/RequestQuotation"))
const QuotationApprovalPage = lazy(() => import("./systems/leads/pages/QuotationApproval"))
const QuotationTrackerPage = lazy(() => import("./systems/leads/pages/QuotationTracker"))
const LeadsCalendarPage = lazy(() => import("./systems/leads/pages/LeadsCalendar"))
import { LeadsAuthProvider } from "./systems/leads/context/AuthContext"
import AdminLayout from "./systems/checklist/components/layout/AdminLayout"

// --- Docs & Subscriptions Imports ---
const DocsDashboard = lazy(() => import("./systems/docs/pages/Dashboard"))
const DocsResourceManager = lazy(() => import("./systems/docs/pages/ResourceManager"))
const AllDocuments = lazy(() => import("./systems/docs/pages/document/AllDocuments"))
const DocumentRenewal = lazy(() => import("./systems/docs/pages/document/DocumentRenewal"))
const SharedDocuments = lazy(() => import("./systems/docs/pages/document/SharedDocuments"))
const AllSubscriptions = lazy(() => import("./systems/docs/pages/subscription/AllSubscriptions"))
const SubscriptionApproval = lazy(() => import("./systems/docs/pages/subscription/SubscriptionApproval"))
const SubscriptionPayment = lazy(() => import("./systems/docs/pages/subscription/SubscriptionPayment"))
const SubscriptionRenewal = lazy(() => import("./systems/docs/pages/subscription/SubscriptionRenewal"))
const AllLoans = lazy(() => import("./systems/docs/pages/loan/AllLoans"))
const LoanForeclosure = lazy(() => import("./systems/docs/pages/loan/LoanForeclosure"))
const LoanNOC = lazy(() => import("./systems/docs/pages/loan/LoanNOC"))

// --- Data & Delegation Imports ---
const DataPage = lazy(() => import("./systems/checklist/pages/admin/DataPage"))
const AdminDataPage = lazy(() => import("./systems/checklist/pages/admin/admin-data-page"))
const AccountDataPage = lazy(() => import("./systems/checklist/pages/delegation"))
const AdminDelegationTask = lazy(() => import("./systems/checklist/pages/delegation-data"))
const AllTasks = lazy(() => import("./systems/checklist/pages/admin/AllTasks"))
const HolidayListPage = lazy(() => import("./systems/checklist/pages/admin/HolidayListPage"))         // New
const WorkingDayCalendarPage = lazy(() => import("./systems/checklist/pages/admin/WorkingDayCalendarPage")) // New
const AdminApprovalPage = lazy(() => import("./systems/checklist/pages/admin/AdminApprovalPage")) // New
const NotificationsPage = lazy(() => import("./systems/checklist/pages/admin/Notifications"))
const TrainingVideo = lazy(() => import("./systems/checklist/pages/admin/TrainingVideo"))

// --- Components ---
import RealtimeLogoutListener from "./systems/checklist/components/RealtimeLogoutListener"
import { MagicToastProvider } from "./context/MagicToastContext"
import { ThemeProvider } from "./context/ThemeContext"

import { isAdministrator } from "./utils/roleUtils"

// --- Route Redirection Helpers ---
const QuotationRedirect = () => {
    const location = useLocation()
    return <Navigate to={`/dashboard/leads/pending-quotation${location.search}`} state={location.state} replace />
}

const AdvancePaymentRedirect = () => {
    const location = useLocation()
    return <Navigate to={`/dashboard/leads/quotation-tracker${location.search}`} state={location.state} replace />
}

// --- Auth Wrapper ---
const ProtectedRoute = ({ children }) => {
    const username = localStorage.getItem("user-name") || "";
    const role = localStorage.getItem("role") || "";
    const rawPageAccess = localStorage.getItem("page_access") || "";

    if (!username) {
        return <Navigate to="/login" replace />
    }

    // ADMINISTRATOR / Super Admin has universal full access without restrictions
    if (isAdministrator(role, username) || rawPageAccess.trim() === "all") {
        return children;
    }

    return children;
}


function App() {
    return (
        <ThemeProvider>
            <MagicToastProvider>
                <Router>
                {/* Realtime listener handles logout logic across tabs */}
                <RealtimeLogoutListener />

                <Suspense fallback={<div className="flex items-center justify-center min-h-screen"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" /></div>}>
                <Routes>
                    {/* --- Public Routes --- */}
                    <Route path="/" element={<Navigate to="/login" replace />} />
                    <Route path="/login" element={<LoginPage />} />

                    {/* --- Main Dashboard Redirect --- */}
                    {/* Redirects /dashboard to /dashboard/portal as canonical default view */}
                    <Route path="/dashboard" element={<Navigate to="/dashboard/portal" replace />} />

                    {/* --- Core Dashboard Routes --- */}
                    <Route
                        path="/dashboard/portal"
                        element={
                            <ProtectedRoute>
                                <PortalDashboard />
                            </ProtectedRoute>
                        }
                    />

                    {/* PC (Process Coordinator) Dashboard: access controlled by the pc_dashboard page permission */}
                    <Route
                        path="/dashboard/pc"
                        element={
                            <ProtectedRoute>
                                <PcDashboard />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/pc/:systemKey/:stageKey"
                        element={
                            <ProtectedRoute>
                                <PcStagePage />
                            </ProtectedRoute>
                        }
                    />

                    <Route
                        path="/dashboard/admin"
                        element={
                            <ProtectedRoute>
                                <AdminDashboard />
                            </ProtectedRoute>
                        }
                    />

                    <Route
                        path="/dashboard/demo"
                        element={
                            <ProtectedRoute>
                                <Demo />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Task Management (Admin Only) --- */}
                    <Route
                        path="/dashboard/assign-task"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "HOD"]}>
                                <AdminAssignTask />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Operational Tasks (All Authenticated Users) --- */}
                    {/* Based on snippet 2, these are open to all users. Add allowedRoles={['admin']} if they should be restricted. */}
                    <Route
                        path="/dashboard/quick-task"
                        element={
                            <ProtectedRoute>
                                <QuickTask />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/checklist"
                        element={
                            <ProtectedRoute>
                                <ChecklistTask />
                            </ProtectedRoute>
                        }
                    />
                    {/*
                    <Route
                        path="/dashboard/maintenance"
                        element={
                            <ProtectedRoute>
                                <MaintenanceTask />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/repair"
                        element={
                            <ProtectedRoute>
                                <RepairTask />
                            </ProtectedRoute>
                        }
                    />
                    */}
                    <Route
                        path="/dashboard/ea-task"
                        element={
                            <ProtectedRoute>
                                <EATask />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/calendar"
                        element={
                            <ProtectedRoute>
                                <CalendarPage />
                            </ProtectedRoute>
                        }
                    />

                    <Route
                        path="/dashboard/task"
                        element={
                            <ProtectedRoute>
                                <AllTasks />
                            </ProtectedRoute>
                        }
                    />

                    <Route
                        path="/dashboard/holiday-list"
                        element={
                            <ProtectedRoute allowedRoles={["admin"]}>
                                <HolidayListPage />
                            </ProtectedRoute>
                        }
                    />

                    <Route
                        path="/dashboard/working-day-calendar"
                        element={
                            <ProtectedRoute>
                                <WorkingDayCalendarPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Data & Reporting (Admin Only) --- */}
                    <Route
                        path="/dashboard/data"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "HOD"]}>
                                <DataPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/data/:category"
                        element={
                            <ProtectedRoute>
                                <DataPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/admin-data"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "HOD"]}>
                                <AdminDataPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/delegation"
                        element={
                            <ProtectedRoute>
                                <AccountDataPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/delegation-data"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "HOD"]}>
                                <AdminDelegationTask />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/admin-approval"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "HOD"]}>
                                <AdminApprovalPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/mis-report"
                        element={
                            <ProtectedRoute allowedRoles={["admin"]}>
                                <MisReport />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/notifications"
                        element={
                            <ProtectedRoute>
                                <NotificationsPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/training-video"
                        element={
                            <ProtectedRoute>
                                <TrainingVideo />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Settings (Checklist System) --- */}
                    <Route
                        path="/dashboard/setting"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "hod", "HOD", "administrator", "user"]}>
                                <Setting />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Global Settings --- */}
                    <Route
                        path="/dashboard/global-settings"
                        element={
                            <ProtectedRoute allowedRoles={["admin", "hod", "HOD", "administrator", "user"]}>
                                <GlobalSettings />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Public Quotation RFQ Form --- */}
                    <Route path="/quotation-form" element={<QuotationPublicPage />} />

                    {/* --- Inventory Management  --- */}
                    <Route
                        path="/dashboard/inventory/:tabId?"
                        element={
                            <ProtectedRoute>
                                <InventoryPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Purchase & Logistics Management --- */}
                    <Route
                        path="/dashboard/purchase"
                        element={<Navigate to="/dashboard/purchase/dashboard" replace />}
                    />
                    <Route
                        path="/dashboard/purchase/:tabId?"
                        element={
                            <ProtectedRoute allowedRoles={["administrator", "admin", "HOD", "hod", "user"]}>
                                <PurchasePage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Purchase Return Management --- */}
                    <Route
                        path="/dashboard/purchase-return"
                        element={<Navigate to="/dashboard/purchase-return/dashboard" replace />}
                    />
                    <Route
                        path="/dashboard/purchase-return/:tabId?"
                        element={
                            <ProtectedRoute allowedRoles={["administrator", "admin", "HOD", "hod", "user"]}>
                                <PurchaseReturnPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- WhatsApp CRM --- */}
                    <Route
                        path="/dashboard/whatsapp"
                        element={<Navigate to="/dashboard/whatsapp/inbox" replace />}
                    />
                    <Route
                        path="/dashboard/whatsapp/inbox"
                        element={
                            <ProtectedRoute>
                                <ChatInboxPage />
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/whatsapp/scheduler"
                        element={
                            <ProtectedRoute>
                                <BroadcastSchedulerPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Query System --- */}
                    <Route
                        path="/dashboard/query"
                        element={<Navigate to="/dashboard/query/new" replace />}
                    />
                    <Route element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
                        <Route path="/dashboard/query/new" element={<QueryFormPage />} />
                        <Route path="/dashboard/query/tracker" element={<QueryTrackerPage />} />
                        <Route path="/dashboard/mis/dashboard" element={<MisDashboardPage />} />
                        <Route path="/dashboard/mis/history_commitment" element={<MisHistoryCommitmentPage />} />
                        <Route path="/dashboard/mis/kpi_kra" element={<MisKpiKraPage />} />
                    </Route>

                    {/* --- MIS (Management Information System) Redirects --- */}
                    <Route path="/dashboard/mis" element={<Navigate to="/dashboard/mis/dashboard" replace />} />
                    <Route path="/mis" element={<Navigate to="/dashboard/mis/dashboard" replace />} />
                    <Route path="/mis/dashboard" element={<Navigate to="/dashboard/mis/dashboard" replace />} />
                    <Route path="/mis/history_commitment" element={<Navigate to="/dashboard/mis/history_commitment" replace />} />
                    <Route
                        path="/mis/kpi_kra"
                        element={<Navigate to="/dashboard/mis/kpi_kra" replace />}
                    />

                    {/* --- Order Management (Order-to-Delivery) --- */}
                    <Route
                        path="/dashboard/order-delivery"
                        element={<Navigate to="/dashboard/order-delivery/dashboard" replace />}
                    />
                    <Route
                        path="/dashboard/order-delivery/:tabId?"
                        element={
                            <ProtectedRoute allowedRoles={["administrator", "admin", "HOD", "hod", "user"]}>
                                <OrderDeliveryPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Order Return System (Customer Return) --- */}
                    <Route
                        path="/dashboard/order-return"
                        element={<Navigate to="/dashboard/order-return/dashboard" replace />}
                    />
                    <Route
                        path="/dashboard/order-return/:tabId?"
                        element={
                            <ProtectedRoute allowedRoles={["administrator", "admin", "HOD", "hod", "user"]}>
                                <OrderReturnPage />
                            </ProtectedRoute>
                        }
                    />

                    {/* --- Leads & CRM System --- */}
                    <Route
                        path="/dashboard/leads"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <LeadsDashboard />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/new-lead"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <NewLeadPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/contacts"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <ContactsPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/followup-tracker"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <FollowupTrackerPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/followup-tracker/new"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <LeadsNewFollowUpPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    {/* Backward-compatibility redirects for renamed pages */}
                    <Route path="/dashboard/leads/new" element={<Navigate to="/dashboard/leads/new-lead" replace />} />
                    <Route path="/dashboard/leads/entry" element={<Navigate to="/dashboard/leads/new-lead" replace />} />
                    <Route path="/dashboard/leads/follow-up" element={<Navigate to="/dashboard/leads/followup-tracker" replace />} />
                    <Route path="/dashboard/leads/follow-up/new" element={<Navigate to="/dashboard/leads/followup-tracker/new" replace />} />
                    <Route
                        path="/dashboard/leads/request-quotation"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <RequestQuotationPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/pending-quotation"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <LeadsQuotationPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/quotation-approval"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <QuotationApprovalPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/quotation-tracker"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <QuotationTrackerPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/dashboard/leads/calendar"
                        element={
                            <ProtectedRoute>
                                <LeadsAuthProvider>
                                    <AdminLayout>
                                        <LeadsCalendarPage />
                                    </AdminLayout>
                                </LeadsAuthProvider>
                            </ProtectedRoute>
                        }
                    />
                    {/* Backward-compatibility redirects for renamed quotation pages with query/state preservation */}
                    <Route
                        path="/dashboard/leads/quotation"
                        element={<QuotationRedirect />}
                    />
                    <Route
                        path="/dashboard/leads/advance-payment"
                        element={<AdvancePaymentRedirect />}
                    />

                    {/* --- Docs & Subscriptions System --- */}
                    <Route
                        path="/dashboard/docs"
                        element={<Navigate to="/dashboard/docs/dashboard" replace />}
                    />
                    <Route element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
                        <Route path="/dashboard/docs/dashboard" element={<DocsDashboard />} />
                        <Route path="/dashboard/docs/resources" element={<DocsResourceManager />} />
                        <Route path="/dashboard/docs/all" element={<AllDocuments />} />
                        <Route path="/dashboard/docs/renewal" element={<DocumentRenewal />} />
                        <Route path="/dashboard/docs/shared" element={<SharedDocuments />} />
                        <Route path="/dashboard/docs/subscription/all" element={<AllSubscriptions />} />
                        <Route path="/dashboard/docs/subscription/approval" element={<SubscriptionApproval />} />
                        <Route path="/dashboard/docs/subscription/payment" element={<SubscriptionPayment />} />
                        <Route path="/dashboard/docs/subscription/renewal" element={<SubscriptionRenewal />} />
                        <Route path="/dashboard/docs/loan/all" element={<AllLoans />} />
                        <Route path="/dashboard/docs/loan/foreclosure" element={<LoanForeclosure />} />
                        <Route path="/dashboard/docs/loan/noc" element={<LoanNOC />} />
                    </Route>

                    {/* --- Backward Compatibility Redirects (From Snippet 1) --- */}
                    {/* These catch old URLs and forward them to the new structure */}
                    <Route path="/admin/*" element={<Navigate to="/dashboard/portal" replace />} />
                    <Route path="/admin/dashboard" element={<Navigate to="/dashboard/portal" replace />} />
                    <Route path="/admin/quick" element={<Navigate to="/dashboard/quick-task" replace />} />
                    <Route path="/admin/assign-task" element={<Navigate to="/dashboard/assign-task" replace />} />
                    <Route path="/admin/delegation-task" element={<Navigate to="/dashboard/delegation-data" replace />} />
                    <Route path="/admin/mis-report" element={<Navigate to="/dashboard/mis-report" replace />} />
                    <Route path="/user/*" element={<Navigate to="/dashboard/portal" replace />} />

                </Routes>
                </Suspense>
            </Router>
            </MagicToastProvider>
        </ThemeProvider>
    )
}

export default App