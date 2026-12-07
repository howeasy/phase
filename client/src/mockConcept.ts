// MOCK-UP ONLY: remember ?concept=cycle|menu before routing drops the query.
const asked = new URLSearchParams(window.location.search).get("concept");
if (asked === "cycle" || asked === "menu") localStorage.setItem("mock-concept", asked);
