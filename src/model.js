/* Only local metadata travels to the page. A library may load creators and
 * attachments lazily, so materialize these records in small batches. */
/* global Zotero */
"use strict";

var PaperCanvasModel = {
	topLevel(items) {
		let out = new Map();
		for (let it of items || []) {
			if (!it) continue;
			let top = it.isRegularItem() ? it : it.topLevelItem;
			if (top && top.isRegularItem() && !top.deleted) out.set(top.id, top);
		}
		return [...out.values()];
	},

	authorsOf(item) {
		let primary = null;
		try {
			primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
		}
		catch (e) {
			primary = null;
		}
		let creators = item.getCreators();
		let authors = creators.filter(c => primary === null || c.creatorTypeID === primary);
		return authors.length ? authors : creators;
	},

	/** The first publication field applicable to the item's type and containing a value. */
	venueOf(item) {
		for (let field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "repository", "publisher"]) {
			try {
				let value = item.getField(field);
				if (value) return value;
			}
			catch (err) {
				// Some fields do not exist for every Zotero item type.
			}
		}
		return "";
	},

	async findPDF(item) {
		try {
			if (item.numAttachments?.() === 0) return null;
			const best = await item.getBestAttachment();
			if (best?.isPDFAttachment()) return { id: String(best.id), key: best.key };
		}
		catch (error) {
			// A missing attachment must not prevent the paper itself from opening.
		}
		return null;
	},


	async paper(item) {
		const authors = this.authorsOf(item);
		return {
			id: String(item.id), key: item.key, type: item.itemType,
			title: item.getField("title") || "Untitled item",
			tags: item.getTags().map(tag => tag.tag),
			doi: item.getField("DOI") || "",
			authors: authors.map(creator => creator.fieldMode === 1
				? creator.lastName : [creator.lastName, creator.firstName].filter(Boolean).join(", ")),
			creator: item.getField("firstCreator") || "",
			first_author: authors[0]?.lastName?.trim() || "",
			year: Number(item.getField("year")) || null,
			venue: this.venueOf(item),
			pdf: await this.findPDF(item),
			notes: item.getNotes().length
		};
	},

	async loadPapers(ids, cancelled) {
		const papers = [];
		const items = this.topLevel(Zotero.Items.get(ids));
		await Zotero.Items.loadDataTypes(items);
		for (let offset = 0; offset < items.length; offset += 16) {
			if (cancelled()) return null;
			const batch = items.slice(offset, offset + 16);
			papers.push(...await Promise.all(batch.map(item => this.paper(item))));
		}
		return papers;
	}
};
