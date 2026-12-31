//! Every metadata change is a [`Command`]. The store runs each in one transaction, records the
//! row-level changeset (its inverse), and returns the affected entities. Undo applies the
//! changeset backward; redo applies it forward (see DECISIONS.md D-014).

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::geometry::NormRect;
use crate::identify::Identification;
use crate::model::{
    AppliesTo, AssetCreditRole, CollectionKind, CreditRole, Domain, DrawingScale, PersonKind,
    Profession, ProjectStatus,
};

/// Something a tag can be applied to.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Target {
    Asset(String),
    Region(String),
    Project(String),
}

/// What to do with tagged items when a tag is deleted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(
    tag = "mode",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DeleteTagMode {
    /// Remove the tag from every item (children move up to the deleted tag's parent).
    Untag,
    /// Re-tag every item with another tag, then delete.
    ReplaceWith { tag_id: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersonInput {
    pub name: String,
    pub kind: Option<PersonKind>,
    pub sort_name: Option<String>,
    pub birth_year: Option<i32>,
    pub death_year: Option<i32>,
    pub country: Option<String>,
    pub website: Option<String>,
    pub note: Option<String>,
    pub aliases: Option<Vec<String>>,
    pub professions: Option<Vec<Profession>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String,
    /// What the work is (building, folly, installation, sculpture, or any other word). Missing
    /// on create: a building. Missing on update: unchanged.
    pub kind: Option<String>,
    pub aliases: Option<Vec<String>>,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub status: Option<ProjectStatus>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub address: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub website: Option<String>,
    pub note: Option<String>,
    /// A short name shown everywhere instead of `name` (D-153), which stays the official name and
    /// is still found by search. Missing or empty: no nickname.
    #[serde(default)]
    pub nickname: Option<String>,
    /// Art or architecture (D-169); the work's images follow it. Missing on create: architecture.
    /// Missing on update: unchanged.
    #[serde(default)]
    pub domain: Option<Domain>,
    /// What a work of art is made of, as a museum label says it ("Oil on canvas"). For this field
    /// and the two below, missing on update leaves it as it is and an empty text clears it, so an
    /// edit that knows nothing of art loses nothing.
    #[serde(default)]
    pub medium: Option<String>,
    #[serde(default)]
    pub dimensions: Option<String>,
    /// The museum or collection that holds it.
    #[serde(default)]
    pub held_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CreditInput {
    pub person_id: String,
    pub role: CreditRole,
}

/// Where the piece is in an image; None for the whole photo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PieceFrame {
    pub asset_id: String,
    pub rect: Option<NormRect>,
}

/// Optional field update: `None` = leave alone, `Some(None)` = clear, `Some(Some(v))` = set.
/// Over JSON: a missing field leaves alone, `null` clears, a value sets (see `double_option`).
pub type Patch<T> = Option<Option<T>>;

/// Deserialize a [`Patch`]: present (even `null`) becomes `Some(..)`; missing stays `None`
/// through `#[serde(default)]`.
fn double_option<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct AssetPatch {
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub title: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub note: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub source_url: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub source_note: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub license_note: Patch<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct TagPatch {
    pub name: Option<String>,
    pub aliases: Option<Vec<String>>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub description: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub color: Patch<String>,
    pub hidden: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct FacetPatch {
    pub name: Option<String>,
    pub show_in_index: Option<bool>,
    pub applies_to: Option<AppliesTo>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub color: Patch<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct RegionPatch {
    pub rect: Option<NormRect>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub label: Patch<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[specta(optional, type = Option<String>)]
    pub note: Patch<String>,
    pub z_index: Option<i64>,
}

/// What a folder rule does to the images under its folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuleActions {
    /// Set this building.
    pub project_id: Option<String>,
    /// Add these tags (source older_rule).
    #[serde(default)]
    pub tag_ids: Vec<String>,
    /// Add these credits.
    #[serde(default)]
    pub credits: Vec<AssetCreditInput>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AssetCreditInput {
    pub person_id: String,
    pub role: AssetCreditRole,
}

/// One collection item: an image or a box.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum ItemRef {
    Asset(String),
    Region(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    // Tags on items
    AddTags {
        targets: Vec<Target>,
        tag_ids: Vec<String>,
    },
    RemoveTags {
        targets: Vec<Target>,
        tag_ids: Vec<String>,
    },

    // Tag tree
    CreateTag {
        facet_id: String,
        parent_id: Option<String>,
        name: String,
    },
    UpdateTag {
        tag_id: String,
        patch: TagPatch,
    },
    MoveTag {
        tag_id: String,
        parent_id: Option<String>,
    },
    MergeTags {
        from_ids: Vec<String>,
        into_id: String,
    },
    DeleteTag {
        tag_id: String,
        mode: DeleteTagMode,
    },

    // Facets
    CreateFacet {
        name: String,
        hierarchical: bool,
        applies_to: AppliesTo,
    },
    UpdateFacet {
        facet_id: String,
        patch: FacetPatch,
    },
    ReorderFacets {
        facet_ids: Vec<String>,
    },
    DeleteFacet {
        facet_id: String,
    },

    // People
    CreatePerson {
        input: PersonInput,
    },
    UpdatePerson {
        person_id: String,
        input: PersonInput,
    },
    DeletePerson {
        person_id: String,
    },
    SetFirmMembers {
        firm_id: String,
        person_ids: Vec<String>,
    },

    // Works (projects): buildings, and things that are not buildings
    CreateProject {
        input: ProjectInput,
        credits: Vec<CreditInput>,
    },
    UpdateProject {
        project_id: String,
        input: ProjectInput,
    },
    SetProjectCredits {
        project_id: String,
        credits: Vec<CreditInput>,
    },
    SetHeroAsset {
        project_id: String,
        asset_id: Option<String>,
    },
    /// Mark works as prominent architecture, or not (D-151).
    SetProminent {
        project_ids: Vec<String>,
        prominent: bool,
    },
    DeleteProject {
        project_id: String,
    },

    // Assets
    SetBuilding {
        asset_ids: Vec<String>,
        project_id: Option<String>,
    },
    AddAssetCredit {
        asset_ids: Vec<String>,
        person_id: String,
        role: AssetCreditRole,
    },
    RemoveAssetCredit {
        asset_ids: Vec<String>,
        person_id: String,
        role: AssetCreditRole,
    },
    SetFavorite {
        asset_ids: Vec<String>,
        favorite: bool,
    },
    /// Images set as an element (D-154, D-161): of no named work, kept for what they show.
    /// Setting it takes the images off their work; setting a work clears it.
    SetAnonymous {
        asset_ids: Vec<String>,
        anonymous: bool,
        /// Which element: a tag put on the images in the same step, so one undo takes back both
        /// (D-163).
        #[serde(default)]
        tag_id: Option<String>,
    },
    UpdateAsset {
        asset_id: String,
        patch: AssetPatch,
    },
    RemoveFromLibrary {
        asset_ids: Vec<String>,
    },
    /// Put images in the art or the architecture half of the library (D-169). An image in a work
    /// takes the work along, and the work its other images.
    SetDomain {
        asset_ids: Vec<String>,
        domain: Domain,
    },
    /// Frame images to the piece each shows (D-170), or show the whole photo again. The files are
    /// not changed. A frame set by hand is never replaced by one Archilog or Claude finds.
    SetCrop {
        frames: Vec<PieceFrame>,
        by_hand: bool,
    },
    /// Set the work an identification found, in one undoable step: the people, the work and the
    /// frame that are missing are added, the tags the library knows are set (D-171).
    ApplyIdentification {
        asset_id: String,
        found: Identification,
    },
    /// The work an identification set is wrong: take the image out of it, and take back the work
    /// and the people that were only added for it.
    RejectIdentification {
        asset_id: String,
    },
    /// Set or clear the scale a drawing is measured with (D-142).
    SetDrawingScale {
        asset_id: String,
        scale: Option<DrawingScale>,
    },

    // Boxes
    CreateRegion {
        asset_id: String,
        rect: NormRect,
        tag_ids: Vec<String>,
        label: Option<String>,
    },
    UpdateRegion {
        region_id: String,
        patch: RegionPatch,
    },
    DuplicateRegion {
        region_id: String,
    },
    DeleteRegions {
        region_ids: Vec<String>,
    },

    // Collections
    CreateCollection {
        name: String,
        kind: CollectionKind,
        query: Option<String>,
    },
    UpdateCollection {
        collection_id: String,
        name: Option<String>,
        #[serde(default, deserialize_with = "double_option")]
        #[specta(optional, type = Option<String>)]
        note: Patch<String>,
        #[serde(default, deserialize_with = "double_option")]
        #[specta(optional, type = Option<String>)]
        query: Patch<String>,
    },
    DeleteCollection {
        collection_id: String,
    },
    AddToCollection {
        collection_id: String,
        items: Vec<ItemRef>,
    },
    RemoveFromCollection {
        collection_id: String,
        item_ids: Vec<String>,
    },
    MoveCollectionItem {
        item_id: String,
        before_item_id: Option<String>,
    },
    SetCollectionItemNote {
        item_id: String,
        note: Option<String>,
    },

    // Folder rules
    CreateFolderRule {
        root_id: String,
        path_glob: String,
        actions: RuleActions,
    },
    UpdateFolderRule {
        rule_id: String,
        path_glob: Option<String>,
        actions: Option<RuleActions>,
        enabled: Option<bool>,
    },
    DeleteFolderRule {
        rule_id: String,
    },
    /// Apply a rule to every image it matches now (it also applies to new images on scan).
    ApplyFolderRule {
        rule_id: String,
    },

    // Keyword mappings (XMP keyword → tag)
    SetKeywordMapping {
        keyword: String,
        tag_id: Option<String>,
    },

    // Starter data
    RemoveStarterData,
}

impl Command {
    /// Short label for undo menus and toasts.
    pub fn label(&self) -> &'static str {
        match self {
            Self::AddTags { .. } => "Add tags",
            Self::RemoveTags { .. } => "Remove tags",
            Self::CreateTag { .. } => "Create tag",
            Self::UpdateTag { .. } => "Edit tag",
            Self::MoveTag { .. } => "Move tag",
            Self::MergeTags { .. } => "Merge tags",
            Self::DeleteTag { .. } => "Delete tag",
            Self::CreateFacet { .. } => "Create facet",
            Self::UpdateFacet { .. } => "Edit facet",
            Self::ReorderFacets { .. } => "Reorder facets",
            Self::DeleteFacet { .. } => "Delete facet",
            Self::CreatePerson { .. } => "Add person",
            Self::UpdatePerson { .. } => "Edit person",
            Self::DeletePerson { .. } => "Delete person",
            Self::SetFirmMembers { .. } => "Edit firm members",
            Self::CreateProject { .. } => "Add work",
            Self::UpdateProject { .. } => "Edit work",
            Self::SetProjectCredits { .. } => "Edit credits",
            Self::SetHeroAsset { .. } => "Set hero image",
            Self::SetProminent {
                prominent: true, ..
            } => "Mark as prominent",
            Self::SetProminent {
                prominent: false, ..
            } => "Unmark as prominent",
            Self::DeleteProject { .. } => "Delete work",
            Self::SetBuilding { .. } => "Set work",
            Self::AddAssetCredit { .. } => "Add credit",
            Self::RemoveAssetCredit { .. } => "Remove credit",
            Self::SetFavorite { favorite: true, .. } => "Favorite",
            Self::SetFavorite {
                favorite: false, ..
            } => "Unfavorite",
            Self::SetAnonymous {
                anonymous: true, ..
            } => "Set as element",
            Self::SetAnonymous {
                anonymous: false, ..
            } => "Unset element",
            Self::UpdateAsset { .. } => "Edit image",
            Self::RemoveFromLibrary { .. } => "Remove from library",
            Self::SetDomain {
                domain: Domain::Art,
                ..
            } => "Move to art",
            Self::SetDomain {
                domain: Domain::Architecture,
                ..
            } => "Move to architecture",
            Self::SetCrop { frames, .. } if frames.iter().all(|f| f.rect.is_none()) => {
                "Show the whole photo"
            }
            Self::SetCrop { .. } => "Crop to the piece",
            Self::ApplyIdentification { .. } => "Set work",
            Self::RejectIdentification { .. } => "Not this work",
            Self::SetDrawingScale { scale: Some(_), .. } => "Set scale",
            Self::SetDrawingScale { scale: None, .. } => "Remove scale",
            Self::CreateRegion { .. } => "Draw snip",
            Self::UpdateRegion { .. } => "Edit snip",
            Self::DuplicateRegion { .. } => "Duplicate snip",
            Self::DeleteRegions { .. } => "Delete snip",
            Self::CreateCollection { .. } => "Create collection",
            Self::UpdateCollection { .. } => "Edit collection",
            Self::DeleteCollection { .. } => "Delete collection",
            Self::AddToCollection { .. } => "Add to collection",
            Self::RemoveFromCollection { .. } => "Remove from collection",
            Self::MoveCollectionItem { .. } => "Reorder collection",
            Self::SetCollectionItemNote { .. } => "Edit note",
            Self::CreateFolderRule { .. } => "Add folder rule",
            Self::UpdateFolderRule { .. } => "Edit folder rule",
            Self::DeleteFolderRule { .. } => "Delete folder rule",
            Self::ApplyFolderRule { .. } => "Apply folder rule",
            Self::SetKeywordMapping { .. } => "Map keyword",
            Self::RemoveStarterData => "Remove starter data",
        }
    }

    /// Destructive commands also show undo in a toast.
    pub fn is_destructive(&self) -> bool {
        matches!(
            self,
            Self::RemoveFromLibrary { .. }
                | Self::DeleteTag { .. }
                | Self::MergeTags { .. }
                | Self::DeleteRegions { .. }
                | Self::DeleteFacet { .. }
                | Self::DeletePerson { .. }
                | Self::DeleteProject { .. }
                | Self::DeleteCollection { .. }
                | Self::RemoveStarterData
                | Self::ApplyFolderRule { .. }
                | Self::DeleteFolderRule { .. }
        )
    }
}

/// Entity kinds the frontend caches; used in change events to invalidate queries.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, Type,
)]
#[serde(rename_all = "camelCase")]
pub enum EntityKind {
    Asset,
    File,
    Root,
    Region,
    Tag,
    Facet,
    Person,
    Project,
    Collection,
    FolderRule,
    Setting,
    Job,
    Identification,
}

/// Entities changed by a command or a job, grouped by kind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSet {
    pub entities: Vec<EntityChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EntityChange {
    pub kind: EntityKind,
    pub ids: Vec<String>,
}

impl ChangeSet {
    /// Every kind touched (an import or a restore): the UI refreshes everything.
    pub fn everything() -> Self {
        use EntityKind::*;
        Self {
            entities: [
                Asset, File, Root, Region, Tag, Facet, Person, Project, Collection, FolderRule,
                Setting,
            ]
            .into_iter()
            .map(|kind| EntityChange { kind, ids: vec![] })
            .collect(),
        }
    }

    pub fn add(&mut self, kind: EntityKind, id: impl Into<String>) {
        let id = id.into();
        match self.entities.iter_mut().find(|e| e.kind == kind) {
            Some(e) => {
                if !e.ids.contains(&id) {
                    e.ids.push(id);
                }
            }
            None => self.entities.push(EntityChange {
                kind,
                ids: vec![id],
            }),
        }
    }

    pub fn kind(&mut self, kind: EntityKind) {
        if !self.entities.iter().any(|e| e.kind == kind) {
            self.entities.push(EntityChange { kind, ids: vec![] });
        }
    }

    pub fn is_empty(&self) -> bool {
        self.entities.is_empty()
    }

    pub fn merge(&mut self, other: ChangeSet) {
        for e in other.entities {
            if e.ids.is_empty() {
                self.kind(e.kind);
            }
            for id in e.ids {
                self.add(e.kind, id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_distinguishes_missing_null_and_value() {
        let p: AssetPatch = serde_json::from_str(r#"{"note": null, "title": "Stair"}"#).unwrap();
        assert_eq!(p.title, Some(Some("Stair".into())));
        assert_eq!(p.note, Some(None));
        assert_eq!(p.source_url, None);
    }
}
