import React from 'react';

function Footer() {
  return (
    <footer className="w-full border-t border-gray-200 dark:border-gray-800 bg-transparent text-gray-500 dark:text-gray-400 py-5 mt-10">
      <div className="max-w-7xl mx-auto text-center px-4 sm:px-6 lg:px-8">
        <p className="text-xs">
          © {new Date().getFullYear()} Lyle Denzell Trillanes. All rights reserved.
        </p>
      </div>
    </footer>
  );
}

export default Footer;
