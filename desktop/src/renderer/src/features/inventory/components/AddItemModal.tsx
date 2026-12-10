import { useState, type SubmitEvent } from 'react';
import { stringSchema } from '@pos/shared/json';
import { parseMajorToMinor } from '@pos/shared/money';
import { Button } from '@/components/base/buttons/button';
import { FileUpload } from '@/components/base/file-upload/file-upload';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { ProductThumb } from '@/ui/ProductThumb';
import type { NewInventoryItem } from '../types';

const FORM_ID = 'add-inventory-item-form';
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

interface AddItemModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onAdd: (item: NewInventoryItem) => void;
}

export function AddItemModal({ isOpen, onClose, onAdd }: AddItemModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {isOpen && <AddItemForm onAdd={onAdd} />}
    </Modal>
  );
}

interface FieldErrors {
  name?: string | undefined;
  category?: string | undefined;
  price?: string | undefined;
  quantity?: string | undefined;
  unit?: string | undefined;
  reorderLevel?: string | undefined;
  image?: string | undefined;
}

/** Parses a non-negative whole number; returns null when invalid. */
function parseCount(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;

  return Number(text.trim());
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = stringSchema.safeParse(reader.result);

      if (parsed.success) {
        resolve(parsed.data);
      } else {
        reject(new Error('Could not read image file'));
      }
    };

    reader.onerror = () => {
      reject(new Error('Could not read image file'));
    };

    reader.readAsDataURL(file);
  });
}

/** Mounted only while the modal is open, so every open starts with a blank form. */
function AddItemForm({ onAdd }: { readonly onAdd: (item: NewInventoryItem) => void }) {
  const close = useModalClose();
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [reorderLevel, setReorderLevel] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});

  const clear = (field: keyof FieldErrors): void => {
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const handleImageFile = (file: File): void => {
    clear('image');
    readFileAsDataUrl(file)
      .then((dataUrl) => {
        setImageUrl(dataUrl);
        setImageName(file.name);
      })
      .catch(() => {
        setErrors((current) => ({ ...current, image: 'Could not read that image file' }));
      });
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const priceCents = parseMajorToMinor(price, 2);
    const quantityValue = parseCount(quantity);
    const reorderValue = parseCount(reorderLevel);
    const next: FieldErrors = {};

    if (name.trim() === '') next.name = 'Enter the product name';

    if (category.trim() === '') next.category = 'Enter a category';

    if (priceCents === null || priceCents <= 0) next.price = 'Enter a valid price, e.g. 12.50';

    if (quantityValue === null) next.quantity = 'Enter a whole number';

    if (unit.trim() === '') next.unit = 'Enter a unit, e.g. pcs';

    if (reorderValue === null) next.reorderLevel = 'Enter a whole number';

    if (
      Object.keys(next).length > 0 ||
      priceCents === null ||
      quantityValue === null ||
      reorderValue === null
    ) {
      setErrors(next);

      return;
    }

    onAdd({
      sku: sku.trim(),
      barcode: barcode.trim() === '' ? null : barcode.trim(),
      name: name.trim(),
      category: category.trim(),
      priceCents,
      quantity: quantityValue,
      unit: unit.trim(),
      reorderLevel: reorderValue,
      expiresOn: expiresOn === '' ? null : expiresOn,
      imageUrl,
    });
    close();
  };

  return (
    <>
      <ModalHeader title="Add product" description="Products added here appear in Inventory and on the POS screen." />
      <ModalBody>
        <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {/* Product image upload or preview */}
          <div className="flex flex-col gap-1.5">
            <span className="text-caption-1-medium text-text-primary">Product image</span>
            {imageUrl !== null ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <ProductThumb src={imageUrl} alt={name || 'Product preview'} className="size-12 shrink-0 rounded-xl" />
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-body-medium text-text-primary">
                      {imageName ?? 'Product photo'}
                    </span>
                    <span className="text-caption-1-regular text-text-tertiary">Ready to use on POS</span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => {
                    setImageUrl(null);
                    setImageName(null);
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : (
              <FileUpload
                instant
                allowedExtensions={IMAGE_EXTENSIONS}
                maxBytes={MAX_IMAGE_BYTES}
                onUploadComplete={handleImageFile}
                className="h-[132px]"
              />
            )}
            {errors.image !== undefined && (
              <p role="alert" className="text-caption-1-medium text-text-error-primary">
                {errors.image}
              </p>
            )}
          </div>

          <Input
            label="Product name"
            placeholder="e.g. Organic Whole Milk 1L"
            value={name}
            onChange={(value) => {
              setName(value);
              clear('name');
            }}
            isInvalid={errors.name !== undefined}
            errorMessage={errors.name}
            autoFocus
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="SKU"
              placeholder="e.g. DRY-101"
              value={sku}
              onChange={setSku}
              hint="Auto-generated if blank"
            />
            <Input
              label="Barcode / EAN"
              placeholder="e.g. 8901012001014"
              inputMode="numeric"
              value={barcode}
              onChange={setBarcode}
              hint="Optional"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Category"
              placeholder="e.g. Dairy & Fresh"
              value={category}
              onChange={(value) => {
                setCategory(value);
                clear('category');
              }}
              isInvalid={errors.category !== undefined}
              errorMessage={errors.category}
            />
            <Input
              label="Selling price ($)"
              placeholder="4.49"
              inputMode="decimal"
              value={price}
              onChange={(value) => {
                setPrice(value);
                clear('price');
              }}
              isInvalid={errors.price !== undefined}
              errorMessage={errors.price}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Quantity in stock"
              placeholder="0"
              inputMode="numeric"
              value={quantity}
              onChange={(value) => {
                setQuantity(value);
                clear('quantity');
              }}
              isInvalid={errors.quantity !== undefined}
              errorMessage={errors.quantity}
            />
            <Input
              label="Unit"
              placeholder="pcs, packs, btl, cartons"
              value={unit}
              onChange={(value) => {
                setUnit(value);
                clear('unit');
              }}
              isInvalid={errors.unit !== undefined}
              errorMessage={errors.unit}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Reorder at"
              placeholder="0"
              inputMode="numeric"
              value={reorderLevel}
              onChange={(value) => {
                setReorderLevel(value);
                clear('reorderLevel');
              }}
              isInvalid={errors.reorderLevel !== undefined}
              errorMessage={errors.reorderLevel}
            />
            <Input label="Expiry date" type="date" value={expiresOn} onChange={setExpiresOn} hint="Optional" />
          </div>
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID}>
          Add product
        </Button>
      </ModalFooter>
    </>
  );
}
