import React from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Web3Provider } from "./context/Web3Context";
import { Navbar } from "./components/Navbar";
import { ExplorePage } from "./pages/ExplorePage";
import { MyDonationsPage } from "./pages/MyDonationsPage";
import { OrganizerDashboardPage } from "./pages/OrganizerDashboardPage";
import { CampaignDetailPage } from "./pages/CampaignDetailPage";
import { TrackerPage } from "./pages/TrackerPage";
import { CreateCampaignPage } from "./pages/CreateCampaignPage";
import { RecipientPortalPage } from "./pages/RecipientPortalPage";
import { AdminPanelPage } from "./pages/AdminPanelPage";

export const App: React.FC = () => {
  return (
    <Web3Provider>
      <BrowserRouter>
        <div className="min-h-screen flex flex-col bg-slate-50/70 text-slate-900">
          <Navbar />
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
            <Routes>
              <Route path="/" element={<ExplorePage />} />
              <Route path="/my-donations" element={<MyDonationsPage />} />
              <Route path="/organizer" element={<OrganizerDashboardPage />} />
              <Route path="/campaign/:id" element={<CampaignDetailPage />} />
              <Route path="/tracker" element={<TrackerPage />} />
              <Route path="/create" element={<CreateCampaignPage />} />
              <Route path="/recipient" element={<RecipientPortalPage />} />
              <Route path="/admin" element={<AdminPanelPage />} />
            </Routes>
          </main>
          <footer className="border-t border-slate-200/70 bg-white py-4 text-center text-xs text-slate-400">
            TrustFund &mdash; Transparent Donor-to-Recipient Charity Tracking
          </footer>
        </div>
      </BrowserRouter>
    </Web3Provider>
  );
};

export default App;
