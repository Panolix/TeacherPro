import { useTranslation } from "../../i18n/useTranslation";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

interface SidebarDialogsProps {
  renameModal: { isDirectory: boolean; currentName: string } | null;
  renameInput: string;
  onRenameInputChange: (value: string) => void;
  onCloseRename: () => void;
  onSubmitRename: () => void;
  newFolderModalOpen: boolean;
  selectedSub: string | null | undefined;
  newFolderName: string;
  onNewFolderNameChange: (value: string) => void;
  onCloseNewFolder: () => void;
  onSubmitNewFolder: () => void;
}

export function SidebarDialogs({
  renameModal,
  renameInput,
  onRenameInputChange,
  onCloseRename,
  onSubmitRename,
  newFolderModalOpen,
  selectedSub,
  newFolderName,
  onNewFolderNameChange,
  onCloseNewFolder,
  onSubmitNewFolder,
}: SidebarDialogsProps) {
  const { t } = useTranslation();

  return (
    <>
      <Dialog
        open={!!renameModal}
        onClose={onCloseRename}
        title={
          renameModal
            ? t(
                renameModal.isDirectory
                  ? "sidebar.renameDialog.folderTitle"
                  : "sidebar.renameDialog.fileTitle",
              )
            : ""
        }
        description={
          renameModal
            ? t("sidebar.renameDialog.currentName", {
                name: renameModal.currentName,
              })
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onCloseRename}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onSubmitRename}
              disabled={!renameInput.trim()}
            >
              {t("common.rename")}
            </Button>
          </>
        }
      >
        <input
          data-autofocus
          type="text"
          value={renameInput}
          onChange={(e) => onRenameInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmitRename();
          }}
          placeholder={t("sidebar.renameDialog.newNamePlaceholder")}
          className="tp-input"
        />
      </Dialog>

      <Dialog
        open={newFolderModalOpen}
        onClose={onCloseNewFolder}
        title={t("sidebar.createFolderDialog.title")}
        description={
          selectedSub
            ? t("sidebar.createFolderDialog.inside", { name: selectedSub })
            : t("sidebar.createFolderDialog.atVaultRoot")
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onCloseNewFolder}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onSubmitNewFolder}
              disabled={!newFolderName.trim()}
            >
              {t("common.create")}
            </Button>
          </>
        }
      >
        <input
          data-autofocus
          type="text"
          value={newFolderName}
          onChange={(e) => onNewFolderNameChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmitNewFolder();
          }}
          placeholder={t("sidebar.createFolderDialog.folderNamePlaceholder")}
          className="tp-input"
        />
      </Dialog>
    </>
  );
}
