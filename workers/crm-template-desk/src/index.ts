import { Worker } from "@notionhq/workers"

const worker = new Worker()
export default worker

/**
 * CRM Template Desk — the CRM Desk front end (Contacts, Companies, Deals),
 * cut down to the workFlowers CRM Template's databases.
 *
 * Same block as `crm-deal-desk`, minus everything that template doesn't have:
 * no FX Rates / deal currency (values are summed as they are), no Referred by,
 * no Lead Source, no Declined stage, and no summary on Meetings or Emails. It
 * adds the two fields the template's "Start here" steps lean on: Next action
 * and Follow-up date.
 *
 * Kept portable on purpose, because the template is duplicated into other
 * workspaces: no data source or page ids anywhere. Each key's description
 * names the template property it expects, so the config panel doubles as the
 * binding checklist. **The declared `type` must equal the bound property's
 * type exactly** or the key silently resolves to unbound.
 */
worker.customBlock("crmTemplateDesk", {
	path: "./blocks/crm-desk",
	command: "npx vite build",
	output: "dist",
	version: 1,
	grants: [
		{ action: "page.read", resource: "data_sources" },
		{ action: "page.insert", resource: "data_sources" },
		{ action: "page.update", resource: "data_sources" },
		{ action: "user", resource: "workspace" },
	],
	dataSources: {
		deals: {
			name: "Deals",
			description:
				"The pipeline. Written to: the block creates deals and updates their stage and fields. Template: Deals (in Contacts, Companies & Deals).",
			icon: { type: "emoji", emoji: "⚡️" },
			properties: {
				name: {
					name: "Deal name",
					description: "Title property. Template: Deal Name.",
					type: "title",
				},
				stage: {
					name: "Stage",
					description:
						"Status property. Template: Deal Stage. The block gates movement between stages, so the option names must match: Lead, Proposal, Negotiation, In signing, Closed Won, Closed Lost.",
					type: "status",
				},
				dealType: {
					name: "Type",
					description:
						"Select. Template: Type. Required from Proposal onwards.",
					type: "select",
				},
				value: {
					name: "Value",
					description:
						"Number. Template: Value. Required from Proposal onwards and must be above zero to close won.",
					type: "number",
				},
				probability: {
					name: "Probability",
					description:
						"Number (percent). Template: Probability. Win probability 0–1, optional; weights the pipeline figure.",
					type: "number",
				},
				expectedClose: {
					name: "Expected close",
					description:
						"Date. Template: Expected Close. Required from Negotiation onwards.",
					type: "date",
				},
				actualClose: {
					name: "Actual close",
					description:
						"Date. Template: Actual Close. Shown read-only and written back unchanged; no stage requires it.",
					type: "date",
				},
				company: {
					name: "Company",
					description:
						"Relation to Companies (limit 1). Template: Company. Drives the Contact picker — pick this first.",
					type: "relation",
				},
				contact: {
					name: "Contact",
					description:
						"Relation to Contacts (limit 1). Template: Contact. The block only offers contacts belonging to the selected company.",
					type: "relation",
				},
				lostReason: {
					name: "Lost reason",
					description:
						"Select. Template: Lost Reason. Required by Closed Lost; cleared automatically when a deal leaves it.",
					type: "select",
				},
				nextAction: {
					name: "Next action",
					description: "Text. Template: Next action. Optional.",
					type: "rich_text",
				},
				followUp: {
					name: "Follow-up date",
					description: "Date. Template: Follow-up date. Optional.",
					type: "date",
				},
				description: {
					name: "Description",
					description: "Text. Template: Description.",
					type: "rich_text",
				},
				owner: {
					name: "Owner",
					description:
						"Person. Template: Owner. Read-only — shown on the deal, never written.",
					type: "people",
				},
				meetingNotes: {
					name: "Meetings",
					description:
						"Relation to Meetings. Template: Meetings. Read-only; the linked pages are rendered on the deal.",
					type: "relation",
				},
				emails: {
					name: "Emails",
					description:
						"Relation to Emails. Template: Emails. Read-only; the linked pages are rendered on the deal.",
					type: "relation",
				},
			},
		},
		companies: {
			name: "Companies",
			description:
				"Accounts. Written to: the block creates companies and edits their core fields. Template: Companies.",
			icon: { type: "emoji", emoji: "🏢" },
			properties: {
				name: {
					name: "Company name",
					description: "Title property. Template: Company Name.",
					type: "title",
				},
				website: {
					name: "Website",
					description: "URL. Template: Website.",
					type: "url",
				},
				description: {
					name: "Description",
					description: "Text. Template: Description.",
					type: "rich_text",
				},
				industry: {
					name: "Industry",
					description: "Select. Template: Industry.",
					type: "select",
				},
				size: {
					name: "Size",
					description: "Select. Template: Size.",
					type: "select",
				},
				country: {
					name: "Country",
					description: "Select. Template: Country.",
					type: "select",
				},
				contacts: {
					name: "Contacts",
					description: "Relation to Contacts. Template: Contacts. Read-only.",
					type: "relation",
				},
				deals: {
					name: "Deals",
					description: "Relation to Deals. Template: Deals. Read-only.",
					type: "relation",
				},
				meetingNotes: {
					name: "Meetings",
					description: "Relation to Meetings. Template: Meetings. Read-only.",
					type: "relation",
				},
				emails: {
					name: "Emails",
					description: "Relation to Emails. Template: Emails. Read-only.",
					type: "relation",
				},
			},
		},
		contacts: {
			name: "Contacts",
			description:
				"People. Written to: the block creates contacts and edits their core fields. Template: Contacts. The company relation is what makes the Contact picker pre-filterable — without it the picker falls back to offering everyone.",
			icon: { type: "emoji", emoji: "👤" },
			properties: {
				name: {
					name: "Contact name",
					description: "Title property. Template: Name.",
					type: "title",
				},
				firstName: {
					name: "First name",
					description: "Text. Template: First Name.",
					type: "rich_text",
				},
				lastName: {
					name: "Last name",
					description: "Text. Template: Last Name.",
					type: "rich_text",
				},
				jobTitle: {
					name: "Job title",
					description: "Text. Template: Job Title.",
					type: "rich_text",
				},
				email: {
					name: "Email",
					description: "Email. Template: Primary Email.",
					type: "email",
				},
				phone: {
					name: "Phone",
					description: "Phone number. Template: Primary Phone.",
					type: "phone_number",
				},
				linkedin: {
					name: "LinkedIn",
					description: "URL. Template: Linkedin.",
					type: "url",
				},
				note: {
					name: "Note",
					description: "Text. Template: Note.",
					type: "rich_text",
				},
				country: {
					name: "Country",
					description: "Select. Template: Country.",
					type: "select",
				},
				owner: {
					name: "Owner",
					description:
						"Person. Template: Owner. Read-only — shown on the contact, never written.",
					type: "people",
				},
				company: {
					name: "Related company",
					description:
						"Relation to Companies. Template: Related Company. The join that pre-filters the Contact picker on deals.",
					type: "relation",
				},
				deals: {
					name: "Deals",
					description: "Relation to Deals. Template: Deals. Read-only.",
					type: "relation",
				},
				meetingNotes: {
					name: "Meetings",
					description: "Relation to Meetings. Template: Meetings. Read-only.",
					type: "relation",
				},
				emails: {
					name: "Emails",
					description: "Relation to Emails. Template: Emails. Read-only.",
					type: "relation",
				},
			},
		},
		meetingNotes: {
			name: "Meetings",
			description:
				"Read-only. Template: Meetings (in Meetings & Emails). The block reads a record's linked meetings through this binding, so bind it for the linked panels to load.",
			icon: { type: "emoji", emoji: "🗨️" },
			properties: {
				title: {
					name: "Title",
					description: "Title property. Template: Title.",
					type: "title",
				},
				date: {
					name: "Date",
					description: "Date. Template: Date.",
					type: "date",
				},
				type: {
					name: "Type",
					description: "Select. Template: Type.",
					type: "select",
				},
			},
		},
		emails: {
			name: "Emails",
			description:
				"Read-only. Template: Emails (in Meetings & Emails). The block reads a record's linked emails through this binding, so bind it for the linked panels to load.",
			icon: { type: "emoji", emoji: "✉️" },
			properties: {
				title: {
					name: "Subject",
					description: "Title property. Template: Subject.",
					type: "title",
				},
				date: {
					name: "Date received",
					description: "Date. Template: Date Received.",
					type: "date",
				},
				from: {
					name: "From",
					description: "Email. Template: From.",
					type: "email",
				},
			},
		},
	},
})
