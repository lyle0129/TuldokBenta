// pages/Payroll.jsx
import { useState } from "react";
import AdjustmentsPanel from "../components/payroll/AdjustmentsPanel";
import CommissionsPanel from "../components/payroll/CommissionsPanel";
import PayProfilesPanel from "../components/payroll/PayProfilesPanel";
import PayslipsPanel from "../components/payroll/PayslipsPanel";

const TABS = [
  { id: "payslips", label: "Payslips" },
  { id: "adjustments", label: "Adjustments & CA" },
  { id: "profiles", label: "Pay Profiles" },
  { id: "commissions", label: "Commissions" },
];

const Payroll = () => {
  const [activeTab, setActiveTab] = useState("payslips");

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="text-2xl sm:text-3xl font-bold mb-5 text-gray-800 dark:text-gray-100">
        Payroll &amp; Profiles
      </h1>

      <div
        role="tablist"
        aria-label="Payroll sections"
        className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-700 mb-6 pb-2"
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 min-h-11 rounded-md text-sm font-medium transition-colors ${
                selected
                  ? "bg-blue-600 text-white"
                  : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "payslips" && <PayslipsPanel />}
      {activeTab === "adjustments" && <AdjustmentsPanel />}
      {activeTab === "profiles" && <PayProfilesPanel />}
      {activeTab === "commissions" && <CommissionsPanel />}
    </div>
  );
};

export default Payroll;
