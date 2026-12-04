// Kindred Labs SDPN public search RC1. Public feature catalog only.
export const catalog = Object.freeze([
  {
    "id": "network",
    "title": "SDPN",
    "category": "Overview",
    "description": "Strata Data Port Network homepage, file sharing and device connection.",
    "href": "/",
    "keywords": "network strata sdpn home"
  },
  {
    "id": "connect",
    "title": "Connect devices",
    "category": "Connections",
    "description": "Pair two browsers by exchanging a connection code, then use the device connection workspace.",
    "href": "/connect.html",
    "keywords": "peer browser device pairing code connect send receive"
  },
  {
    "id": "correspond",
    "title": "Correspond — share a file",
    "category": "Tools",
    "description": "Select a file, encrypt it locally, and download a protected Strata package.",
    "href": "/",
    "keywords": "correspond share encrypt file protected package send"
  },
  {
    "id": "workspace",
    "title": "Strata Workspace",
    "category": "Tools",
    "description": "Protect or open a Strata file package in the browser workspace.",
    "href": "/app.html",
    "keywords": "create call encrypt decrypt recover files package workspace"
  },
  {
    "id": "activity",
    "title": "Network activity",
    "category": "Evidence",
    "description": "Explore the public operations and measured performance page.",
    "href": "/performance.html",
    "keywords": "activity speed performance benchmark operations"
  },
  {
    "id": "proof",
    "title": "Protocol evidence",
    "category": "Evidence",
    "description": "Inspect the public technical evidence and proof interface.",
    "href": "/proof.html",
    "keywords": "proof evidence protocol verification integrity recovery"
  },
  {
    "id": "create",
    "title": "Create an encrypted package",
    "category": "Tools",
    "description": "Open the workspace to create a package from a file.",
    "href": "/app.html",
    "keywords": "create package encrypt file"
  },
  {
    "id": "receive",
    "title": "Receive and open a package",
    "category": "Tools",
    "description": "Open the workspace to recover a received Strata package using its passphrase.",
    "href": "/app.html",
    "keywords": "receive call decrypt recovery passphrase"
  },
  {
    "id": "peer",
    "title": "Peer-to-peer connection",
    "category": "Connections",
    "description": "Use the device connection page to exchange a pairing code with another device.",
    "href": "/connect.html",
    "keywords": "peer p2p connection pairing message transfer"
  }
].map(Object.freeze));
function tokens(value){return String(value).normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]}
export function search(query,category="All",limit=20){if(typeof query!=="string"||query.length>160||!Number.isInteger(limit)||limit<1||limit>50)return [];const terms=[...new Set(tokens(query))].slice(0,16);if(!terms.length)return [];return catalog.filter(d=>category==="All"||d.category===category).map(d=>{const title=tokens(d.title),body=tokens(d.description+" "+d.keywords),phrase=terms.join(" "),t=title.join(" ");let score=0,matched=0;for(const term of terms){let weight=title.includes(term)?8:body.includes(term)?4:title.some(x=>x.startsWith(term))?3:body.some(x=>x.startsWith(term))?1:0;if(weight){matched++;score+=weight}}if(t===phrase)score+=30;else if(t.includes(phrase))score+=12;return {id:d.id,title:d.title,category:d.category,description:d.description,href:d.href,score,matched}}).filter(d=>d.matched>0).sort((a,b)=>b.matched-a.matched||b.score-a.score||a.id.localeCompare(b.id)).slice(0,limit)}
